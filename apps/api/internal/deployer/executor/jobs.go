package executor

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/devin/oh-my-workbench/api/internal/deployer/docker"
	"github.com/gin-gonic/gin"
)

const (
	jobStarting    = "starting"
	jobRunning     = "running"
	jobPaused      = "paused"
	jobCompleted   = "completed"
	jobFailed      = "failed"
	jobCancelled   = "cancelled"
	jobTimedOut    = "timed_out"
	jobInterrupted = "interrupted"
	jobTTL         = 30 * time.Minute
	jobLogLimit    = 8 << 20
	maxJobs        = 32

	servicePause   = "pause"
	serviceResume  = "resume"
	serviceRestart = "restart"
)

var validJobID = regexp.MustCompile("^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$")

type jobMeta struct {
	ID               string    `json:"jobId"`
	Session          string    `json:"sessionId"`
	Run              string    `json:"runId"`
	Status           string    `json:"status"`
	ExitCode         *int      `json:"exitCode,omitempty"`
	Finished         time.Time `json:"finished,omitempty"`
	Started          time.Time `json:"started"`
	OutputIncomplete bool      `json:"outputIncomplete"`
	ServiceName      string    `json:"serviceName,omitempty"`
	LogVersion       int       `json:"logVersion,omitempty"`
}

type job struct {
	jobMeta
	service    *execRequest
	process    *docker.Process
	input      bool
	cancel     context.CancelFunc
	done       chan struct{}
	size       int64
	restarting bool
	logFailed  bool
}

// jobReceipt keeps the replay command private to the executor.
type jobReceipt struct {
	jobMeta
	Service *execRequest `json:"service,omitempty"`
}
type jobStore struct {
	engine    *docker.Client
	container string
	lock      *os.File
	closing   bool
	mu        sync.Mutex
	root      *os.Root
	entries   map[string]*job
	wg        sync.WaitGroup
}

// openJobs recovers terminal receipts and marks commands belonging to a previous worker interrupted.
func openJobs(dir string) (*jobStore, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	// One live worker may own a workspace ledger; a replacement must never interrupt another live owner's receipts.
	lock, err := root.OpenFile(".owner", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		root.Close()
		return nil, err
	}
	if err = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		lock.Close()
		root.Close()
		return nil, fmt.Errorf("job ledger is already in use: %w", err)
	}
	ready := false
	defer func() {
		if !ready {
			lock.Close()
			root.Close()
		}
	}()
	s := &jobStore{root: root, lock: lock, entries: map[string]*job{}}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		id, ok := strings.CutSuffix(entry.Name(), ".json")
		if !ok || !validJobID.MatchString(id) {
			continue
		}
		data, err := root.ReadFile(entry.Name())
		if err != nil {
			return nil, err
		}
		j := &job{done: make(chan struct{})}
		var receipt jobReceipt
		if err = json.Unmarshal(data, &receipt); err != nil || receipt.ID != id {
			return nil, fmt.Errorf("invalid job receipt %s", id)
		}
		j.jobMeta, j.service = receipt.jobMeta, receipt.Service
		if j.Status == jobStarting || j.Status == jobRunning || j.Status == jobPaused {
			j.Status = jobInterrupted
			j.OutputIncomplete = true
			j.Finished = time.Now()
			if err = s.save(j); err != nil {
				return nil, err
			}
		}
		close(j.done)
		s.entries[id] = j
	}
	s.prune(false)
	ready = true
	return s, nil
}

// save publishes a complete receipt before making a new command or its terminal state visible.
func (s *jobStore) save(j *job) error {
	data, err := json.Marshal(jobReceipt{jobMeta: j.jobMeta, Service: j.service})
	if err != nil {
		return err
	}
	tmp := j.ID + ".tmp"
	if err = s.root.WriteFile(tmp, data, 0600); err != nil {
		return err
	}
	return s.root.Rename(tmp, j.ID+".json")
}

// prune removes expired jobs, or the oldest terminal receipt when a new command needs capacity.
func (s *jobStore) prune(reserveSlot bool) {
	var oldest *job
	for _, j := range s.entries {
		if j.cancel != nil || j.restarting {
			continue
		}
		if time.Since(j.Finished) > jobTTL {
			s.expire(j)
			continue
		}
		if oldest == nil || j.Finished.Before(oldest.Finished) {
			oldest = j
		}
	}
	if reserveSlot && len(s.entries) >= maxJobs && oldest != nil {
		s.expire(oldest)
	}
}

// expire removes the receipt last so a failed log deletion can be retried on the next sweep.
func (s *jobStore) expire(j *job) {
	for _, suffix := range []string{".log", ".json"} {
		if err := s.root.Remove(j.ID + suffix); err != nil && !errors.Is(err, os.ErrNotExist) {
			slog.Warn("job cleanup failed", "job", j.ID, "error", err)
			return
		}
	}
	delete(s.entries, j.ID)
}

// close interrupts owned groups and waits for their final log receipts.
func (s *jobStore) close() {
	s.mu.Lock()
	s.closing = true
	for _, j := range s.entries {
		if j.cancel != nil {
			j.cancel()
		}
	}
	s.mu.Unlock()
	s.wg.Wait()
	s.lock.Close()
	s.root.Close()
}

// handleStartJob registers the caller-selected ID before launching the process, so cancellation can name it immediately.
func (s *session) handleStartJob(c *gin.Context) {
	var req struct {
		execRequest
		ID          string `json:"jobId"`
		ServiceName string `json:"serviceName"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxExecReqBodyBytes)
	session, run := c.GetHeader("X-Session-Id"), c.GetHeader("X-Run-Id")
	if c.ShouldBindJSON(&req) != nil || req.Env.Validate() != nil || session == "" || run == "" || len(session) > 128 || len(run) > 128 || !validJobID.MatchString(req.ID) || req.TimeoutSeconds < 0 || req.TimeoutSeconds > maxTimeoutSec {
		jobResponse(c, 400, "invalid job arguments", nil)
		return
	}
	name := strings.TrimSpace(req.ServiceName)
	named := c.FullPath() == "/services"
	if named && (name == "" || utf8.RuneCountInString(name) > 80 || req.TimeoutSeconds != 0) || !named && req.ServiceName != "" {
		jobResponse(c, 400, "invalid service arguments", nil)
		return
	}
	dir, err := resolveWorkDir(req.WorkDir)
	if err != nil {
		jobResponse(c, 400, err.Error(), nil)
		return
	}
	status, message, data := s.jobs.start(c.Request.Context(), req.ID, session, run, dir, name, req.execRequest)
	jobResponse(c, status, message, data)
}

// start records the session ownership and launch receipt before handing the process to its worker.
func (store *jobStore) start(requestCtx context.Context, id, session, run, dir, serviceName string, req execRequest) (int, string, any) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.closing {
		return 503, "executor shutting down", nil
	}
	if store.entries[id] != nil {
		return 409, "job ID already exists", nil
	}
	store.prune(true)
	if len(store.entries) >= maxJobs {
		return 429, "job retention capacity reached", nil
	}
	if requestCtx.Err() != nil {
		return 408, "request cancelled", nil
	}
	log, err := store.root.OpenFile(id+".log", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return 500, "cannot create job log", nil
	}
	j := &job{jobMeta: jobMeta{ID: id, Session: session, Run: run, Status: jobRunning, Started: time.Now()}}
	// Interactive clients must wait for the attached process before sending the first input.
	if serviceName != "" || req.Interactive || req.Terminal {
		j.Status = jobStarting
	}
	if serviceName != "" {
		j.ServiceName = serviceName
		j.LogVersion = 1
		j.service = &req
	}
	if err = store.save(j); err != nil {
		log.Close()
		store.root.Remove(id + ".log")
		return 500, "cannot record job", nil
	}
	store.launch(j, req, dir, log)
	return 200, "success", j.jobMeta
}

// launch registers one execution under the store lock and gives the worker its own lifetime.
func (s *jobStore) launch(j *job, req execRequest, dir string, log *os.File) {
	ctx, cancel := context.WithCancel(context.Background())
	j.cancel = cancel
	j.done = make(chan struct{})
	s.entries[j.ID] = j
	s.wg.Add(1)
	go s.execute(ctx, j, req, dir, log)
}

// execute spools complete UTF-8 frames with explicit stream identity and persists one terminal status.
func (s *jobStore) execute(ctx context.Context, j *job, req execRequest, dir string, log *os.File) {
	defer s.wg.Done()
	tails := map[string][]byte{}
	consume := func(kind string, b []byte, final bool) {
		s.mu.Lock()
		defer s.mu.Unlock()
		if j.logFailed {
			return
		}
		data := append(tails[kind], b...)
		delete(tails, kind)
		for len(data) > 0 {
			end := min(512, len(data))
			if end < len(data) {
				for end > 0 && !utf8.RuneStart(data[end]) {
					end--
				}
				if end == 0 {
					end = min(512, len(data))
				}
			}
			if !final && end == len(data) {
				start := end - 1
				for start > 0 && end-start < utf8.UTFMax && !utf8.RuneStart(data[start]) {
					start--
				}
				if !utf8.FullRune(data[start:]) {
					tails[kind] = append([]byte(nil), data[start:]...)
					end = start
				}
			}
			if end == 0 {
				break
			}
			frame, _ := json.Marshal(execEvent{Type: kind, Data: strings.ToValidUTF8(string(data[:end]), "�")})
			frame = append(frame, '\n')
			if j.size+int64(len(frame)) > jobLogLimit {
				j.OutputIncomplete = true
				if j.service == nil {
					j.logFailed = true
					break
				}
				// Reset cursors at the rotation boundary so live readers can follow the new segment.
				j.LogVersion++
				if err := s.save(j); err != nil {
					j.logFailed = true
					break
				}
				if _, err := log.Seek(0, io.SeekStart); err != nil || log.Truncate(0) != nil {
					j.logFailed = true
					break
				}
				j.size = 0
			}
			n, err := log.Write(frame)
			j.size += int64(n)
			if err != nil {
				j.OutputIncomplete = true
				j.logFailed = true
				break
			}
			if len(tails[kind]) > 0 {
				break
			}
			data = data[end:]
		}
	}
	started := func(process *docker.Process) {
		s.mu.Lock()
		defer s.mu.Unlock()
		j.process = process
		j.input = req.Interactive || req.Terminal
		j.Status = jobRunning
	}
	result, err := s.runProcess(ctx, req, dir, j.service != nil, started, func(kind string, b []byte) { consume(kind, b, false) })
	for _, kind := range []string{"stdout", "stderr"} {
		if len(tails[kind]) > 0 {
			consume(kind, nil, true)
		}
	}
	if err != nil {
		consume("stderr", []byte(err.Error()), true)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := log.Close(); err != nil {
		j.OutputIncomplete = true
	}
	switch {
	case s.closing && ctx.Err() != nil:
		j.Status = jobInterrupted
	case ctx.Err() != nil || result.Cancelled:
		j.Status = jobCancelled
	case result.TimedOut:
		j.Status = jobTimedOut
	case err != nil || result.ExitCode == nil || *result.ExitCode != 0:
		j.Status = jobFailed
	default:
		j.Status = jobCompleted
	}
	j.ExitCode = result.ExitCode
	j.Finished = time.Now()
	j.cancel()
	j.cancel = nil
	j.process = nil
	if err := s.save(j); err != nil {
		j.Status = jobInterrupted
		j.OutputIncomplete = true
	}
	close(j.done)
}

// jobResponse uses the same numeric envelope throughout the job API.
func jobResponse(c *gin.Context, status int, message string, data any) {
	code := status
	if status == 200 {
		code = 0
	}
	c.JSON(status, gin.H{"code": code, "message": message, "data": data})
}

// handleJobs lists only the calling session's jobs, stops its process group, or reads a replayable log page.
func (s *session) handleJobs(c *gin.Context) {
	session := c.GetHeader("X-Session-Id")
	if session == "" {
		jobResponse(c, 400, "missing session", nil)
		return
	}
	var q jobPageQuery
	if err := c.ShouldBindQuery(&q); err != nil || q.Max != 0 && q.Max < 1024 {
		jobResponse(c, 400, "invalid output range", nil)
		return
	}
	if q.Max == 0 {
		q.Max = 8192
	}
	status, message, data := s.jobs.manage(c.Request.Context(), session, c.Param("id"), c.Request.Method == http.MethodDelete, q)
	jobResponse(c, status, message, data)
}

type jobPageQuery struct {
	Cursor     int64 `form:"cursor" binding:"gte=0"`
	Max        int   `form:"maxBytes" binding:"gte=0,lte=32768"`
	LogVersion *int  `form:"logVersion" binding:"omitempty,gte=0"`
	Tail       bool  `form:"tail"`
}

// manage snapshots the receipt under the store lock, then releases it before the handler writes to the network.
func (store *jobStore) manage(ctx context.Context, session, id string, stop bool, q jobPageQuery) (int, string, any) {
	store.mu.Lock()
	defer store.mu.Unlock()
	store.prune(false)
	if id == "" {
		list := []jobMeta{}
		for _, j := range store.entries {
			if (session == "" && j.service != nil) || j.Session == session {
				list = append(list, j.jobMeta)
			}
		}
		sort.Slice(list, func(i, k int) bool { return list[i].Started.Before(list[k].Started) })
		return 200, "success", gin.H{"jobs": list}
	}
	j := store.entries[id]
	if j == nil || (session == "" && j.service == nil) || (session != "" && j.Session != session) {
		return 404, "job unavailable or expired", nil
	}
	if stop {
		if j.restarting {
			return 409, "service is restarting", nil
		}
		if j.cancel != nil {
			j.cancel()
		}
		done := j.done
		store.mu.Unlock()
		select {
		case <-done:
		case <-ctx.Done():
			store.mu.Lock()
			return 408, "request cancelled", nil
		}
		store.mu.Lock()
		return 200, "success", j.jobMeta
	}
	return store.readLog(j, q)
}

// readLog replays complete frames and optionally starts at the most recent bounded segment.
func (store *jobStore) readLog(j *job, q jobPageQuery) (int, string, any) {
	log, err := store.root.Open(j.ID + ".log")
	if err != nil {
		return 410, "job log unavailable", nil
	}
	defer log.Close()
	info, err := log.Stat()
	if err != nil {
		return 500, "cannot stat log", nil
	}
	if q.LogVersion != nil && *q.LogVersion != j.LogVersion {
		q.Cursor = 0
		q.Tail = true
	}
	if q.Tail && info.Size() > int64(q.Max) {
		start := info.Size() - int64(q.Max)
		if _, err = log.Seek(start, io.SeekStart); err != nil {
			return 410, "cannot seek log", nil
		}
		prefix, err := bufio.NewReader(log).ReadBytes('\n')
		if err != nil {
			return 410, "incomplete log frame", nil
		}
		q.Cursor = start + int64(len(prefix))
	}
	if q.Cursor > info.Size() {
		return 416, "invalid cursor", nil
	}
	if q.Cursor > 0 {
		var b [1]byte
		_, err = log.ReadAt(b[:], q.Cursor-1)
		if err != nil || b[0] != '\n' {
			return 416, "invalid cursor", nil
		}
	}
	if _, err = log.Seek(q.Cursor, 0); err != nil {
		return 416, "invalid cursor", nil
	}
	reader := bufio.NewReaderSize(log, 8192)
	next := q.Cursor
	used := 0
	frames := []execEvent{}
	for {
		line, err := reader.ReadSlice('\n')
		if len(line) == 0 && errors.Is(err, io.EOF) {
			break
		}
		var frame execEvent
		if err != nil || !bytes.HasSuffix(line, []byte{'\n'}) || json.Unmarshal(line, &frame) != nil {
			return 410, "incomplete log frame", nil
		}
		if used+len(frame.Data) > q.Max && len(frames) > 0 {
			break
		}
		used += len(frame.Data)
		next += int64(len(line))
		frames = append(frames, frame)
	}
	return 200, "success", gin.H{"jobId": j.ID, "status": j.Status, "exitCode": j.ExitCode, "cursor": q.Cursor, "nextCursor": next, "hasMore": next < info.Size(), "frames": frames, "outputIncomplete": j.OutputIncomplete, "logVersion": j.LogVersion}
}

// handleRetention protects both running jobs and their unexpired output from idle container collection.
func (s *session) handleRetention(c *gin.Context) {
	s.jobs.mu.Lock()
	s.jobs.prune(false)
	retained := len(s.jobs.entries) > 0 || s.foreground.Load() > 0
	s.jobs.mu.Unlock()
	jobResponse(c, 200, "success", gin.H{"retained": retained})
}
