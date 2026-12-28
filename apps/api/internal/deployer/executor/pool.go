// Package executor runs commands in authenticated tool instances, outside the container lifecycle lock.
package executor

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/gin-gonic/gin"
)

// Pool keeps execution credentials and private job receipts off the tool container's filesystem.
type Pool struct {
	Packages func(context.Context, protocol.Ref, protocol.PackageRequest, string, bool, bool) (*protocol.PackageInventory, error)
	Engine   *docker.Client
	Root     string
	mu       sync.Mutex
	sessions map[string]*session
}
type session struct {
	ref        protocol.Ref
	jobs       *jobStore
	handler    *gin.Engine
	ctx        context.Context
	cancel     context.CancelFunc
	requests   sync.WaitGroup
	expiry     *time.Timer
	foreground atomic.Int64
}

// Bind registers only a validated, running tool container. Raw credentials never enter Docker.
func (p *Pool) Bind(ref protocol.Ref, digest string) error {
	if ref.AppID != 0 || !docker.FullID.MatchString(digest) || !docker.FullID.MatchString(ref.Container) {
		return errors.New("invalid execution binding")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.sessions == nil {
		p.sessions = make(map[string]*session)
	}
	if current := p.sessions[digest]; current != nil {
		if current.ref != ref {
			return errors.New("execution credential conflict")
		}
		return nil
	}
	// Only workspaces retain detached jobs. A build has no reusable ledger or restartable service.
	jobs := &jobStore{}
	if ref.BuildID == "" {
		key := ref.WorkspaceID + "\x00" + ref.RootKey
		var err error
		jobs, err = openJobs(filepath.Join(p.Root, "jobs", "workspace", fmt.Sprintf("%x", sha256.Sum256([]byte(key)))))
		if err != nil {
			return err
		}
	}
	jobs.engine = p.Engine
	jobs.container = ref.Container
	ctx, cancel := context.WithCancel(context.Background())
	s := &session{jobs: jobs, ref: ref, ctx: ctx, cancel: cancel}
	r := gin.New()
	r.RedirectTrailingSlash = false
	r.GET("/healthz", s.health)
	r.POST("/exec", s.handleExec)
	if ref.BuildID != "" {
		r.POST("/source", s.source)
		r.POST("/output", s.output)
		s.expiry = time.AfterFunc(15*time.Minute, func() { p.Unbind(ref) })
	} else {
		if p.Packages != nil {
			r.POST("/packages", func(c *gin.Context) {
				var req protocol.PackageRequest
				if protocol.Decode(c.Request.Body, &req) != nil || !req.Valid(true) {
					jobResponse(c, 400, "请检查包名、版本和项目路径", nil)
					return
				}
				s.foreground.Add(1)
				defer s.foreground.Add(-1)
				result, err := p.Packages(c.Request.Context(), ref, req, c.GetHeader("X-Session-Id"), c.GetHeader("X-Install-Approved") == "true", c.GetHeader("X-Install-Ask") == "true")
				if err != nil {
					jobResponse(c, 409, "工具环境不可用", nil)
					return
				}
				// Agent tools receive coordinates, never another session's history.
				result.Events = nil
				jobResponse(c, 200, "success", result)
			})
		}
		r.POST("/jobs", s.handleStartJob)
		r.GET("/jobs", s.handleJobs)
		r.GET("/jobs/:id", s.handleJobs)
		r.DELETE("/jobs/:id", s.handleJobs)
		r.POST("/jobs/:id/stdin", s.write)
		r.POST("/jobs/:id/resize", s.resize)
		r.GET("/job-retention", s.handleRetention)

		r.POST("/services", s.handleStartJob)
		r.GET("/services", s.handleServices)
		r.GET("/services/:id", s.handleServices)
		r.DELETE("/services/:id", s.handleServices)
		r.POST("/services/:id/:action", s.handleServiceControl)
	}
	s.handler = r
	p.sessions[digest] = s
	return nil
}

// Unbind revokes new requests before waiting for in-flight streams and final job receipts.
func (p *Pool) Unbind(ref protocol.Ref) {
	p.mu.Lock()
	for key, s := range p.sessions {
		if s.ref == ref {
			delete(p.sessions, key)
			p.mu.Unlock()
			s.cancel()
			s.requests.Wait()
			if s.expiry != nil {
				s.expiry.Stop()
			} else {
				s.jobs.close()
			}
			return
		}
	}
	p.mu.Unlock()
}

// ServeHTTP selects the instance using the lease credential alone, never a caller-provided container ID.
func (p *Pool) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || !docker.FullID.MatchString(token) {
		http.Error(w, "invalid lease", http.StatusUnauthorized)
		return
	}
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(token)))
	p.mu.Lock()
	s := p.sessions[digest]
	if s != nil {
		s.requests.Add(1)
	}
	p.mu.Unlock()
	if s == nil {
		http.Error(w, "unknown lease", http.StatusUnauthorized)
		return
	}
	defer s.requests.Done()
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	stop := context.AfterFunc(s.ctx, cancel)
	defer stop()
	if s.ref.BuildID == "" || r.URL.Path != "/source" {
		r.Body = http.MaxBytesReader(w, r.Body, maxExecReqBodyBytes)
	}
	s.handler.ServeHTTP(w, r.WithContext(ctx))
}

// health checks the exact container rather than a reusable DNS name.
func (s *session) health(c *gin.Context) {
	info, err := s.jobs.engine.Container(c.Request.Context(), s.ref.Container)
	if err != nil || !info.State.Running {
		c.Status(http.StatusServiceUnavailable)
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok", "workspace": "/workspace"})
}

// interactive finds a live process opened for input by this session only.
func (s *session) interactive(c *gin.Context) *docker.Process {
	s.jobs.mu.Lock()
	defer s.jobs.mu.Unlock()
	j := s.jobs.entries[c.Param("id")]
	if j == nil || j.Session != c.GetHeader("X-Session-Id") {
		jobResponse(c, 404, "unknown job", nil)
		return nil
	}
	if !j.input || j.process == nil {
		jobResponse(c, 409, "input unavailable", nil)
		return nil
	}
	return j.process
}

// write forwards a bounded input frame without recording its contents in the job ledger.
func (s *session) write(c *gin.Context) {
	p := s.interactive(c)
	if p == nil {
		return
	}
	data, err := io.ReadAll(c.Request.Body)
	if err != nil || len(data) == 0 {
		jobResponse(c, 400, "invalid input", nil)
		return
	}
	if err = p.SetWriteDeadline(time.Now().Add(3 * time.Second)); err == nil {
		_, err = p.Write(data)
	}
	if err != nil {
		jobResponse(c, 409, "cannot write input", nil)
		return
	}
	jobResponse(c, 200, "success", gin.H{"written": len(data)})
}

// resize adjusts the PTY of an existing terminal without opening a new process.
func (s *session) resize(c *gin.Context) {
	var req struct {
		Rows int `json:"rows" binding:"min=1,max=4096"`
		Cols int `json:"cols" binding:"min=1,max=4096"`
	}
	if c.ShouldBindJSON(&req) != nil {
		jobResponse(c, 400, "invalid terminal size", nil)
		return
	}
	p := s.interactive(c)
	if p == nil {
		return
	}
	if err := p.Resize(c.Request.Context(), req.Rows, req.Cols); err != nil {
		jobResponse(c, 409, "cannot resize terminal", nil)
		return
	}
	jobResponse(c, 200, "success", nil)
}
