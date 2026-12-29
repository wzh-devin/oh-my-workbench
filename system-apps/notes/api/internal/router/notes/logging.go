package notes

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"runtime"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench-notes/api/internal/domain/appaction"
	domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
	"github.com/devin/oh-my-workbench/packages/verification/go"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgconn"
)

// OperationKey holds a server-defined label, never a raw URL parameter or user input.
const OperationKey = "notes.operation"

// RequestLog correlates browser and delegated operations with the final HTTP outcome.
func RequestLog(stdout, stderr io.Writer) gin.HandlerFunc {
	info := slog.New(slog.NewTextHandler(stdout, nil))
	issues := slog.New(slog.NewTextHandler(stderr, nil))
	return func(c *gin.Context) {
		start := time.Now()
		id := rand.Text()
		c.Header("X-Request-ID", id)
		defer func() {
			failure := recover()
			partial := failure != nil && c.Writer.Written()
			if failure != nil && !partial {
				c.AbortWithStatus(http.StatusInternalServerError)
			}
			status, route := c.Writer.Status(), c.FullPath()
			// The workbench retains only a short tail. Keep failed probes and assets visible.
			if failure == nil && status < 400 && (route == "/ready" || route == "/assets/*filepath") {
				return
			}
			fields := []any{"status", status, "request_id", id}
			if identity, ok := c.Get(IdentityKey); ok {
				fields = append(fields, "via", identity.(*verification.Identity).Via)
			}
			request := []any{"method", c.Request.Method, "route", route, "duration_ms", float64(time.Since(start).Microseconds()) / 1000}
			info.Info("请求", append(request, fields...)...)
			op := c.GetString(OperationKey)
			if op != "" {
				fields = append([]any{"operation", op}, fields...)
			}
			// Log success only after the action transaction has committed.
			if failure == nil && status < 400 {
				if op != "" {
					info.Info("操作", fields...)
				}
				return
			}

			level := slog.LevelWarn
			reason := http.StatusText(status)
			if failure != nil {
				level, reason = slog.LevelError, "panic"
				fields = append(fields, "stack", panicTrace())
			} else {
				if last := c.Errors.Last(); last != nil {
					reason = errorReason(last.Err)
				}
				if status >= 500 {
					level = slog.LevelError
				}
			}
			details := []any{"reason", reason, "route", route}
			issues.Log(c.Request.Context(), level, "错误", append(details, fields...)...)
			if partial {
				// A partial response must not appear to be a successful download.
				panic(http.ErrAbortHandler)
			}
		}()
		c.Next()
	}
}

// errorReason allows only known messages, SQLSTATE or types, never raw database or payload errors.
func errorReason(err error) string {
	for _, known := range []error{
		domain.ErrInvalid, domain.ErrNotFound, domain.ErrConflict, domain.ErrLocked,
		domain.ErrViewName, domain.ErrLastView, domain.ErrViewConflict, domain.ErrUnavailable, domain.ErrRateLimited,
		appaction.ErrArguments, appaction.ErrReplay, appaction.ErrLocked, appaction.ErrConflict, appaction.ErrNotFound,
		verification.ErrIdentity, verification.ErrPurpose, context.Canceled, context.DeadlineExceeded,
	} {
		if errors.Is(err, known) {
			return known.Error()
		}
	}
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		return "SQLSTATE " + pg.Code
	}
	return fmt.Sprintf("%T", err)
}

// panicTrace limits diagnostics to function names and lines. Panic values and arguments may contain plaintext.
func panicTrace() string {
	var pcs [16]uintptr
	n := runtime.Callers(3, pcs[:])
	frames := runtime.CallersFrames(pcs[:n])
	var trace []string
	for {
		frame, more := frames.Next()
		trace = append(trace, fmt.Sprintf("%s:%d", frame.Function, frame.Line))
		if !more {
			return strings.Join(trace, " > ")
		}
	}
}
