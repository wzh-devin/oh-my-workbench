package executor

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

// source unpacks a filtered build context as the tool user in the build's private tmpfs.
// No archive is extracted by the host or made visible to an Agent.
func (s *session) source(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 90*time.Second)
	defer cancel()
	p, err := s.jobs.engine.StartProcess(ctx, s.ref.Container, "/workspace", "tar -xf -", nil, false, true)
	if err != nil {
		jobResponse(c, 500, "cannot start build import", nil)
		return
	}
	defer p.Close()
	stop := context.AfterFunc(ctx, func() { p.Close() })
	defer stop()
	input := http.MaxBytesReader(c.Writer, c.Request.Body, 512<<20)
	// Drain diagnostics while uploading, even if the extractor fails before consuming the archive.
	done := make(chan error, 1)
	go func() { _, err := io.Copy(io.Discard, p); done <- err }()
	if _, err = io.Copy(p, input); err == nil {
		err = p.CloseWrite()
	}
	if err != nil {
		jobResponse(c, 400, "cannot upload build context", nil)
		return
	}
	if err = <-done; err != nil {
		jobResponse(c, 500, "build import disconnected", nil)
		return
	}
	code, err := p.ExitCode(ctx)
	if err != nil || code != 0 {
		jobResponse(c, 400, "cannot extract build context", nil)
		return
	}
	jobResponse(c, 200, "success", nil)
}

// output collects only a successful, bounded tar from the requested directory in this build.
func (s *session) output(c *gin.Context) {
	raw, err := io.ReadAll(c.Request.Body)
	dir, dirErr := resolveWorkDir(string(raw))
	if err != nil || dirErr != nil || dir == "/workspace" {
		jobResponse(c, 400, "invalid build output", nil)
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 60*time.Second)
	defer cancel()
	p, err := s.jobs.engine.StartProcess(ctx, s.ref.Container, dir, "tar -cf - .", nil, false, false)
	if err != nil {
		jobResponse(c, 400, "output directory unavailable", nil)
		return
	}
	defer p.Close()
	stop := context.AfterFunc(ctx, func() { p.Close() })
	defer stop()
	// Never return a partial archive if tar fails, the directory changes or the limit is exceeded.
	var archive bytes.Buffer
	err = p.Output(func(stream string, data []byte) {
		if stream != "stdout" {
			return
		}
		if archive.Len()+len(data) > 64<<20 {
			cancel()
			return
		}
		archive.Write(data)
	})
	if err != nil || ctx.Err() != nil {
		jobResponse(c, 400, "output incomplete or too large", nil)
		return
	}
	code, err := p.ExitCode(ctx)
	if err != nil || code != 0 {
		jobResponse(c, 400, "cannot archive output", nil)
		return
	}
	c.Data(http.StatusOK, "application/x-tar", archive.Bytes())
}
