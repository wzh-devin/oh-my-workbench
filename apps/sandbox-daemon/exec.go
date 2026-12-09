package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"

	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
)

const (
	defaultTimeoutSec   = 60
	maxTimeoutSec       = 600
	defaultMaxOutput    = 256 * 1024 // 默认单命令最多回传 256 KiB
	hardMaxOutput       = 2 * 1024 * 1024
	maxExecReqBodyBytes = 64 * 1024
)

type daemonServer struct {
	workspaceDir string
	token        string
	jobs         *jobStore
}

type execRequest struct {
	Command        string `json:"command" binding:"required"`
	WorkDir        string `json:"workDir"`        // 相对 WORKSPACE_DIR 的子目录，留空表示根目录
	TimeoutSeconds int    `json:"timeoutSeconds"` // 默认 60s，最大 600s
	MaxOutputBytes int    `json:"maxOutputBytes"` // 默认 256 KiB，最大 2 MiB
}

// execEvent 是 NDJSON 流式输出的每一帧：stdout / stderr / exit / error。
type execEvent struct {
	Type      string `json:"type"`
	Data      string `json:"data,omitempty"`
	ExitCode  *int   `json:"exitCode,omitempty"`
	TimedOut  bool   `json:"timedOut,omitempty"`
	Cancelled bool   `json:"cancelled,omitempty"`
	Truncated bool   `json:"truncated,omitempty"`
}

func (s *daemonServer) requireAuth() gin.HandlerFunc {
	return func(c *gin.Context) {
		authHeader := c.GetHeader("Authorization")
		const prefix = "Bearer "
		if !strings.HasPrefix(authHeader, prefix) ||
			subtle.ConstantTimeCompare([]byte(authHeader[len(prefix):]), []byte(s.token)) != 1 {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    "UNAUTHORIZED",
				"message": "invalid or missing bearer token",
			})
			return
		}
		c.Next()
	}
}

func (s *daemonServer) handleHealthz(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"status":    "ok",
		"workspace": s.workspaceDir,
	})
}

// resolveWorkDir 确保命令工作目录严格落在 WORKSPACE_DIR 内，禁止通过 .. 逃逸。
func (s *daemonServer) resolveWorkDir(relDir string) (string, error) {
	absRoot, err := filepath.EvalSymlinks(s.workspaceDir)
	if err != nil {
		return "", err
	}
	trimmed := strings.TrimSpace(relDir)
	if trimmed == "" || trimmed == "." {
		return absRoot, nil
	}
	if filepath.IsAbs(trimmed) {
		return "", errors.New("workDir must be relative")
	}
	target, err := filepath.EvalSymlinks(filepath.Join(absRoot, filepath.Clean(trimmed)))
	if err != nil {
		return "", errors.New("workDir does not exist or is not accessible")
	}
	rel, err := filepath.Rel(absRoot, target)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", errors.New("workDir escapes workspace root")
	}
	info, err := os.Stat(target)
	if err != nil || !info.IsDir() {
		return "", errors.New("workDir does not exist or is not a directory")
	}
	return target, nil
}

// handleExec 在独立进程组内执行命令，以 NDJSON 流式回传 stdout/stderr 及最终退出状态。
func (s *daemonServer) handleExec(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(
		c.Writer,
		c.Request.Body,
		maxExecReqBodyBytes,
	)
	var req execRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_BODY", "message": "invalid json or missing command"})
		return
	}

	workDir, err := s.resolveWorkDir(req.WorkDir)
	if err != nil {
		c.JSON(
			http.StatusBadRequest,
			gin.H{
				"code":    "INVALID_WORKDIR",
				"message": err.Error(),
			},
		)
		return
	}

	c.Header("Content-Type", "application/x-ndjson")
	c.Header("Cache-Control", "no-store")
	c.Header("X-Accel-Buffering", "no")
	maxOutput := req.MaxOutputBytes
	if maxOutput <= 0 {
		maxOutput = defaultMaxOutput
	}
	maxOutput = min(maxOutput, hardMaxOutput)
	truncated := false
	encoder := json.NewEncoder(c.Writer)
	// runProcess serializes both pipes before calling the consumer.
	result, err := runProcess(c.Request.Context(), req, workDir, nil, func(kind string, data []byte) {
		size := min(maxOutput, len(data))
		if size < len(data) {
			truncated = true
		}
		if size > 0 {
			_ = encoder.Encode(execEvent{Type: kind, Data: string(data[:size])})
			c.Writer.Flush()
			maxOutput -= size
		}
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": 500, "message": err.Error(), "data": nil})
		return
	}
	result.Truncated = truncated
	_ = encoder.Encode(result)
	c.Writer.Flush()
}

// pipeOutput serializes stdout/stderr at the sink while os/exec drains both pipes.
type pipeOutput struct {
	kind    string
	mu      *sync.Mutex
	consume func(string, []byte)
}

// Write keeps one emission indivisible and always drains the process stream.
func (w pipeOutput) Write(b []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.consume(w.kind, b)
	return len(b), nil
}

// runProcess owns a process group. Only explicitly named services supply a launch callback and run without a deadline.
func runProcess(parent context.Context, req execRequest, dir string, started func(*os.Process), consume func(string, []byte)) (execEvent, error) {
	ctx := parent
	if started == nil {
		timeout := req.TimeoutSeconds
		if timeout <= 0 {
			timeout = defaultTimeoutSec
		}
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(parent, time.Duration(min(timeout, maxTimeoutSec))*time.Second)
		defer cancel()
	}
	cmd := exec.CommandContext(ctx, "/bin/bash", "-lc", req.Command)
	cmd.Dir = dir
	// The daemon bearer is only for the trusted client, never a command environment variable.
	for _, v := range os.Environ() {
		if !strings.HasPrefix(v, "SANDBOX_TOKEN=") {
			cmd.Env = append(cmd.Env, v)
		}
	}

	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	// Cancellation kills the whole group, including descendants retaining stdout pipes.
	cmd.Cancel = func() error {
		err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		if errors.Is(err, syscall.ESRCH) {
			return os.ErrProcessDone
		}
		return err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return execEvent{}, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return execEvent{}, err
	}
	if err = cmd.Start(); err != nil {
		return execEvent{}, err
	}
	if started != nil {
		started(cmd.Process)
	}
	// Wait for inherited pipes before reaping the leader. A shell that exits first must not detach its children from the command deadline.
	var mu sync.Mutex
	// Detached descendants may retain a pipe outside the command group. Cancellation still bounds the drain.
	stopDrain := context.AfterFunc(ctx, func() { stdout.Close(); stderr.Close() })
	defer stopDrain()
	var drains sync.WaitGroup
	drains.Go(func() { _, _ = io.Copy(pipeOutput{"stdout", &mu, consume}, stdout) })
	drains.Go(func() { _, _ = io.Copy(pipeOutput{"stderr", &mu, consume}, stderr) })
	drains.Wait()
	err = cmd.Wait()
	code := cmd.ProcessState.ExitCode()
	if err != nil && code == 0 {
		code = -1
	}
	return execEvent{Type: "exit", ExitCode: &code, TimedOut: errors.Is(ctx.Err(), context.DeadlineExceeded), Cancelled: errors.Is(ctx.Err(), context.Canceled)}, nil
}
