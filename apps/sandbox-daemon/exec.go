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
	killGracePeriod     = 2 * time.Second
	maxExecReqBodyBytes = 64 * 1024
)

type daemonServer struct {
	workspaceDir string
	token        string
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
	absRoot, err := filepath.Abs(s.workspaceDir)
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
	target := filepath.Join(absRoot, filepath.Clean(trimmed))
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
				"code": "INVALID_WORKDIR",
				"message": err.Error(),
			},
		)
		return
	}

	timeoutSec := req.TimeoutSeconds
	if timeoutSec <= 0 {
		timeoutSec = defaultTimeoutSec
	} else if timeoutSec > maxTimeoutSec {
		timeoutSec = maxTimeoutSec
	}

	maxOutput := req.MaxOutputBytes
	if maxOutput <= 0 {
		maxOutput = defaultMaxOutput
	} else if maxOutput > hardMaxOutput {
		maxOutput = hardMaxOutput
	}

	// 创建独立进程组（Setpgid: true），便于超时或取消时一次性清理整个子进程树
	cmd := exec.Command("/bin/bash", "-lc", req.Command)
	cmd.Dir = workDir
	cmd.SysProcAttr = &syscall.SysProcAttr{
		Setpgid: true,
	}

	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "PIPE_ERROR", "message": err.Error()})
		return
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "PIPE_ERROR", "message": err.Error()})
		return
	}

	if err := cmd.Start(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "START_FAILED", "message": err.Error()})
		return
	}

	// 切换到 NDJSON 流式响应头
	c.Writer.Header().Set("Content-Type", "application/x-ndjson")
	c.Writer.Header().Set("Cache-Control", "no-store")
	c.Writer.Header().Set("X-Accel-Buffering", "no")
	c.Writer.WriteHeader(http.StatusOK)

	flusher, _ := c.Writer.(http.Flusher)
	var writeMu sync.Mutex
	var totalBytes int
	var truncated bool

	emit := func(ev execEvent) {
		// 写锁，防止同一时间并发写入
		writeMu.Lock()
		defer writeMu.Unlock()

		raw, err := json.Marshal(ev)
		if err != nil {
			return
		}

		// 写入pipe，以ndJson流的格式来写
		_, _ = c.Writer.Write(append(raw, '\n'))
		if flusher != nil {
			flusher.Flush()
		}
	}

	// 启动超时/取消监听器：向整个进程组 (-pid) 发送 SIGTERM -> 宽限后 SIGKILL
	execCtx, cancel := context.WithTimeout(
		c.Request.Context(),
		time.Duration(timeoutSec) * time.Second,
	)
	defer cancel()

	doneCh := make(chan struct{})
	var timeOut, cancelled bool
	var stateMu sync.Mutex

	go func() {
		select {
		case <-doneCh:
			return
		case <-execCtx.Done():
			stateMu.Lock()
			if errors.Is(execCtx.Err(), context.DeadlineExceeded) {
				timeOut = true
			} else {
				cancelled = true
			}
			stateMu.Unlock()

			pid := cmd.Process.Pid
			// 负数 pid 表示向整个进程组发信号
			_ = syscall.Kill(-pid, syscall.SIGTERM)
			select {
			case <-doneCh:
			case <-time.After(killGracePeriod):
				_ = syscall.Kill(-pid, syscall.SIGKILL)
			}
		}
	}()

	// 并发读取 stdout 与 stderr，超限后丢弃剩余输出但持续排空管道防止阻塞
	var wg sync.WaitGroup
	streamPipe := func(streamType string, r io.Reader) {
		defer wg.Done()
		buf := make([]byte, 4096)
		for {
			n, readErr := r.Read(buf)
			if n > 0 {
				writeMu.Lock()
				remain := maxOutput - totalBytes
				if remain > 0 {
					chunk := buf[:n]
					if n > remain {
						chunk = buf[:remain]
						truncated = true
					}
					totalBytes += len(chunk)
					raw, _ := json.Marshal(execEvent{
						Type: streamType,
						Data: string(chunk),
					})
					_, _ = c.Writer.Write(append(raw, '\n'))
					if flusher != nil {
						flusher.Flush()
					}
				} else {
					truncated = true
				}
				writeMu.Unlock()
			}
			if readErr != nil {
				return
			}
		}
	}

	wg.Add(2)
	go streamPipe("stdout", stdoutPipe)
	go streamPipe("stderr", stderrPipe)

	// 必须先等两个管道读完，再调 cmd.Wait()
	wg.Wait()
	waitErr := cmd.Wait()
	close(doneCh)

	exitCode := 0
	if waitErr != nil {
		var exitErr *exec.ExitError
		if errors.As(waitErr, &exitErr) {
			exitCode = exitErr.ExitCode()
		} else {
			exitCode = -1
		}
	}

	stateMu.Lock()
	wasTimedOut := timeOut
	wasCancelled := cancelled
	stateMu.Unlock()

	writeMu.Lock()
	wasTruncated := truncated
	writeMu.Unlock()

	emit(execEvent{
		Type: "exit",
		ExitCode:  &exitCode,
		TimedOut:  wasTimedOut,
		Cancelled: wasCancelled,
		Truncated: wasTruncated,
	})
}