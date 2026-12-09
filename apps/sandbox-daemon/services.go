package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
)

// handleServices exposes named jobs to the trusted workspace API without a chat filter.
func (s *daemonServer) handleServices(c *gin.Context) {
	var q jobPageQuery
	if err := c.ShouldBindQuery(&q); err != nil || q.Max != 0 && q.Max < 1024 {
		jobResponse(c, 400, "invalid output range", nil)
		return
	}
	if q.Max == 0 {
		q.Max = 32768
	}
	status, message, data := s.jobs.manage(c.Request.Context(), "", c.Param("id"), c.Request.Method == http.MethodDelete, q)
	jobResponse(c, status, message, data)
}

// handleServiceControl validates the requested transition before touching the job store.
func (s *daemonServer) handleServiceControl(c *gin.Context) {
	id, action := c.Param("id"), c.Param("action")
	if !validJobID.MatchString(id) || action != servicePause && action != serviceResume && action != serviceRestart {
		jobResponse(c, 400, "invalid service action", nil)
		return
	}
	status, message, data := s.jobs.controlService(c.Request.Context(), s.resolveWorkDir, id, action)
	jobResponse(c, status, message, data)
}

// controlService signals the live process group or replaces it after its final receipt is committed.
func (s *jobStore) controlService(ctx context.Context, resolveDir func(string) (string, error), id, action string) (int, string, any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.prune(false)
	j := s.entries[id]
	if j == nil || j.service == nil {
		return 404, "service unavailable or expired", nil
	}
	if s.closing || j.restarting {
		return 409, "service cannot change state now", nil
	}
	if action != serviceRestart {
		from, to, signal := jobRunning, jobPaused, syscall.SIGSTOP
		if action == serviceResume {
			from, to, signal = jobPaused, jobRunning, syscall.SIGCONT
		}
		if j.Status == to && j.cancel != nil {
			return 200, "success", j.jobMeta
		}
		if j.Status != from || j.process == nil || j.process.Signal(syscall.Signal(0)) != nil {
			return 409, "service is not in the required state", nil
		}
		if err := syscall.Kill(-j.process.Pid, signal); err != nil {
			if errors.Is(err, syscall.ESRCH) {
				return 409, "service process has exited", nil
			}
			return 500, "cannot signal service process", nil
		}
		j.Status = to
		return 200, "success", j.jobMeta
	}

	dir, err := resolveDir(j.service.WorkDir)
	if err != nil {
		return 409, "service working directory is unavailable", nil
	}
	j.restarting = true
	defer func() { j.restarting = false }()
	if j.cancel != nil {
		j.cancel()
	}
	done := j.done
	s.mu.Unlock()
	select {
	case <-done:
	case <-ctx.Done():
	}
	s.mu.Lock()
	if s.closing || ctx.Err() != nil {
		return 409, "service restart interrupted", nil
	}

	// Keep the service identity and log cursor while starting a new process.
	log, err := s.root.OpenFile(id+".log", os.O_WRONLY, 0600)
	if err != nil {
		return 500, "cannot open service log", nil
	}
	size, err := log.Seek(0, io.SeekEnd)
	if err != nil {
		log.Close()
		return 500, "cannot seek service log", nil
	}
	next := &daemonJob{jobMeta: j.jobMeta, service: j.service, size: size}
	next.Status = jobStarting
	next.Started = time.Now()
	next.Finished = time.Time{}
	next.ExitCode = nil
	if err := s.save(next); err != nil {
		log.Close()
		return 500, "cannot record service restart", nil
	}
	s.launch(next, execRequest{Command: next.service.Command}, dir, log)
	return 200, "success", next.jobMeta
}
