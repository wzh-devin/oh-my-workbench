package executor

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/gin-gonic/gin"
)

const (
	defaultTimeoutSec   = 60
	maxTimeoutSec       = 600
	defaultMaxOutput    = 256 * 1024 // 默认单命令最多回传 256 KiB
	hardMaxOutput       = 2 * 1024 * 1024
	maxExecReqBodyBytes = 64 * 1024
)

type execRequest struct {
	Env            protocol.Variables `json:"env,omitempty"`
	Interactive    bool               `json:"interactive"`
	Terminal       bool               `json:"terminal"`
	Command        string             `json:"command" binding:"required"`
	WorkDir        string             `json:"workDir"`        // 相对 WORKSPACE_DIR 的子目录，留空表示根目录
	TimeoutSeconds int                `json:"timeoutSeconds"` // 默认 60s，最大 600s
	MaxOutputBytes int                `json:"maxOutputBytes"` // 默认 256 KiB，最大 2 MiB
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

// resolveWorkDir checks the relative path here and the physical directory at exec time inside the sandbox.
func resolveWorkDir(dir string) (string, error) {
	if path.IsAbs(dir) || strings.ContainsRune(dir, 0) {
		return "", errors.New("invalid work directory")
	}
	clean := path.Clean(dir)
	if clean == ".." || strings.HasPrefix(clean, "../") {
		return "", errors.New("work directory escapes workspace")
	}
	return path.Join("/workspace", clean), nil
}

// handleExec 在独立进程组内执行命令，以 NDJSON 流式回传 stdout/stderr 及最终退出状态。
func (s *session) handleExec(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(
		c.Writer,
		c.Request.Body,
		maxExecReqBodyBytes,
	)
	var req execRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.Env.Validate() != nil || req.Interactive || req.Terminal {
		c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_BODY", "message": "invalid command or environment"})
		return
	}

	workDir, err := resolveWorkDir(req.WorkDir)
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
	s.foreground.Add(1)
	defer s.foreground.Add(-1)
	result, err := s.jobs.runProcess(c.Request.Context(), req, workDir, false, nil, func(kind string, data []byte) {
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

// runProcess drains one attached job and explicitly terminates the group on timeout or cancellation.
func (s *jobStore) runProcess(parent context.Context, req execRequest, dir string, service bool, started func(*docker.Process), consume func(string, []byte)) (execEvent, error) {
	ctx := parent
	if !service {
		seconds := req.TimeoutSeconds
		if seconds <= 0 {
			seconds = defaultTimeoutSec
		}
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(parent, time.Duration(min(seconds, maxTimeoutSec))*time.Second)
		defer cancel()
	}
	// Pass values to Docker separately so the shell never interprets them as command text.
	env := make([]string, 0, len(req.Env))
	for key, value := range req.Env {
		env = append(env, key+"="+value)
	}
	p, err := s.engine.StartProcess(ctx, s.container, dir, req.Command, env, req.Terminal, req.Interactive || req.Terminal)
	if err != nil {
		return execEvent{}, err
	}
	defer p.Close()
	if started != nil {
		started(p)
	}
	// Closing a Docker stream alone does not stop an exec. Bound cleanup independently of the caller.
	finished := make(chan struct{})
	stop := context.AfterFunc(ctx, func() {
		defer close(finished)
		cleanup, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		if err := p.Signal(cleanup, "KILL"); err != nil {
			slog.Warn("job group cancellation failed", "error", err)
		}
		p.Close()
	})
	err = p.Output(consume)
	if !stop() {
		<-finished
	}
	if err != nil && ctx.Err() == nil {
		return execEvent{}, err
	}
	inspect, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	code, err := p.ExitCode(inspect)
	if err != nil && ctx.Err() == nil {
		return execEvent{}, err
	}
	return execEvent{Type: "exit", ExitCode: &code, TimedOut: errors.Is(ctx.Err(), context.DeadlineExceeded), Cancelled: errors.Is(ctx.Err(), context.Canceled)}, nil
}

// PackageCommand runs a worker-owned script with separate argument values and bounded, private output.
func PackageCommand(ctx context.Context, engine *docker.Client, container, project, script string, vars protocol.Variables) (string, int, error) {
	dir, err := resolveWorkDir(project)
	if err != nil {
		return "", 0, err
	}
	jobs := jobStore{engine: engine, container: container}
	var output strings.Builder
	const limit = 512 << 10
	event, err := jobs.runProcess(ctx, execRequest{Command: script, Env: vars, TimeoutSeconds: maxTimeoutSec}, dir, false, nil, func(kind string, chunk []byte) {
		if kind == "stdout" && output.Len() <= limit {
			output.Write(chunk[:min(len(chunk), limit+1-output.Len())])
		}
	})
	if err != nil {
		return "", 0, err
	}
	if event.Cancelled || event.TimedOut || output.Len() > limit {
		return "", 0, errors.New("package command interrupted or output too large")
	}
	return output.String(), *event.ExitCode, nil
}
