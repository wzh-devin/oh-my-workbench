package notes

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"

	"github.com/devin/oh-my-workbench/packages/verification/go"
	"github.com/gin-gonic/gin"

	note_domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
	note_req "github.com/devin/oh-my-workbench-notes/api/internal/domain/req/notes"
	note_resp "github.com/devin/oh-my-workbench-notes/api/internal/domain/resp/notes"
	note_service "github.com/devin/oh-my-workbench-notes/api/internal/service/notes"
	"github.com/devin/oh-my-workbench-notes/api/internal/shared/response"
)

const OwnerKey = "owner"
const SessionKey = "sid"

const IdentityKey = "identity"

type Router struct {
	service *note_service.Service
}

// NewRouter binds the application routes behind the authenticated gateway middleware.
func NewRouter(service *note_service.Service) *Router {
	return &Router{service: service}
}

// fail records the cause for safe classification and returns the existing public error.
func fail(c *gin.Context, err error) {
	c.Error(err)
	status := http.StatusServiceUnavailable
	message := "记事本暂不可用，请重试"
	switch {
	case errors.Is(err, note_domain.ErrInvalid), errors.Is(err, note_domain.ErrLastView), errors.Is(err, note_domain.ErrViewName):
		status = 400
		message = err.Error()
	case errors.Is(err, note_domain.ErrNotFound):
		status = 404
		message = err.Error()
	case errors.Is(err, note_domain.ErrConflict), errors.Is(err, note_domain.ErrViewConflict):
		status = 409
		message = err.Error()
	case errors.Is(err, note_domain.ErrLocked):
		status = 423
		message = err.Error()
	case errors.Is(err, note_domain.ErrUnavailable):
		message = err.Error()
	case errors.Is(err, note_domain.ErrRateLimited):
		status = 429
		message = err.Error()
		c.Header("Retry-After", "60")
	}
	response.Fail(c, status, message)
}

func bind(c *gin.Context, value any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, (note_domain.MaxBody*6)+(64<<10))
	if err := c.ShouldBindJSON(value); err != nil {
		fail(c, note_domain.ErrInvalid)
		return false
	}
	return true
}

// accessSession scopes a temporary grant to a signed browser login and a single editor.
func accessSession(c *gin.Context) string {
	context := c.GetHeader("X-Notes-Context")
	if len(context) != 36 || strings.ContainsAny(context, " \r\n\t") {
		return ""
	}
	sum := sha256.Sum256([]byte(c.GetString(SessionKey) + ":" + context))
	return c.GetString(SessionKey) + ":" + hex.EncodeToString(sum[:])
}

// ids resolves the signed owner and validates route parameters.
func ids(c *gin.Context) (int64, int64, string, bool) {
	user := c.GetInt64(OwnerKey)
	session := accessSession(c)
	var id int64
	if text := c.Param("id"); text != "" {
		var err error
		id, err = note_domain.ParseID(text)
		if err != nil {
			fail(c, err)
			return 0, 0, "", false
		}
	}
	return user, id, session, true
}

func result(c *gin.Context, value any, err error) {
	if err != nil {
		fail(c, err)
		return
	}
	response.Success(c, value)
}

// RegisterRoutes exposes the private notes API for signed browser requests.
func (h *Router) RegisterRoutes(r *gin.RouterGroup) {
	r.Use(func(c *gin.Context) { c.Header("Cache-Control", "no-store") })
	h.attachments(r)
	r.GET("/views", func(c *gin.Context) {
		c.Set(OperationKey, "查询视图")
		out, err := h.service.Views(c.Request.Context(), c.GetInt64(OwnerKey))
		result(c, out, err)
	})
	for path, label := range map[string]string{"/views/save": "创建视图", "/views/update": "更新视图"} {
		r.POST(path, func(c *gin.Context) {
			c.Set(OperationKey, label)
			var input note_req.SaveViewRequest
			if !bind(c, &input) {
				return
			}
			if strings.HasSuffix(c.FullPath(), "/update") != (input.ID != "") {
				fail(c, note_domain.ErrInvalid)
				return
			}
			out, err := h.service.SaveView(c.Request.Context(), c.GetInt64(OwnerKey), input)
			result(c, out, err)
		})
	}
	r.POST("/views/delete", func(c *gin.Context) {
		c.Set(OperationKey, "删除视图")
		var target note_req.TargetRequest
		if !bind(c, &target) {
			return
		}
		result(c, nil, h.service.DeleteView(c.Request.Context(), c.GetInt64(OwnerKey), target))
	})
	r.GET("/notebooks", func(c *gin.Context) {
		c.Set(OperationKey, "查询笔记本")
		out, err := h.service.Notebooks(c.Request.Context(), c.GetInt64(OwnerKey))
		result(c, out, err)
	})
	for path, label := range map[string]string{"/notebooks/save": "创建笔记本", "/notebooks/update": "更新笔记本"} {
		r.POST(path, func(c *gin.Context) {
			c.Set(OperationKey, label)
			var input note_req.SaveNotebookRequest
			if !bind(c, &input) {
				return
			}
			if strings.HasSuffix(c.FullPath(), "/update") != (input.ID != "") {
				fail(c, note_domain.ErrInvalid)
				return
			}
			out, err := h.service.SaveNotebook(c.Request.Context(), c.GetInt64(OwnerKey), input.TargetRequest, input.Name)
			result(c, out, err)
		})
	}
	r.POST("/notebooks/lock", func(c *gin.Context) {
		c.Set(OperationKey, "修改笔记本锁定状态")
		var input note_req.LockNotebookRequest
		if !bind(c, &input) {
			return
		}
		out, err := h.service.LockNotebook(c.Request.Context(), c.GetInt64(OwnerKey), accessSession(c), input)
		result(c, out, err)
	})
	r.POST("/notebooks/deleteBatch", func(c *gin.Context) {
		c.Set(OperationKey, "删除笔记本")
		var input note_req.BatchRequest
		if !bind(c, &input) {
			return
		}
		result(c, nil, h.service.DeleteNotebooks(c.Request.Context(), c.GetInt64(OwnerKey), input.Targets))
	})
	r.POST("/page", func(c *gin.Context) {
		c.Set(OperationKey, "检索笔记")
		var input note_req.NotePageRequest
		if !bind(c, &input) {
			return
		}
		out, err := h.service.Page(c.Request.Context(), c.GetInt64(OwnerKey), input)
		result(c, out, err)
	})
	for path, label := range map[string]string{"/save": "创建笔记", "/update": "更新笔记"} {
		r.POST(path, func(c *gin.Context) {
			c.Set(OperationKey, label)
			var input note_req.SaveNoteRequest
			if !bind(c, &input) {
				return
			}
			if strings.HasSuffix(c.FullPath(), "/update") != (input.ID != "") {
				fail(c, note_domain.ErrInvalid)
				return
			}
			out, err := h.service.Save(c.Request.Context(), c.GetInt64(OwnerKey), accessSession(c), input, false)
			result(c, out, err)
		})
	}
	for path, action := range map[string]struct{ mode, label string }{
		"/deleteBatch":  {"delete", "移入回收站"},
		"/restoreBatch": {"restore", "恢复笔记"},
		"/purgeBatch":   {"purge", "永久删除笔记"},
	} {
		r.POST(path, func(c *gin.Context) {
			c.Set(OperationKey, action.label)
			var input note_req.BatchRequest
			if !bind(c, &input) {
				return
			}
			result(c, nil, h.service.Batch(c.Request.Context(), c.GetInt64(OwnerKey), accessSession(c), input.Targets, action.mode))
		})
	}
	r.POST("/challenge", func(c *gin.Context) {
		c.Set(OperationKey, "申请验证")
		target, err := h.service.Challenge(c.MustGet(IdentityKey).(*verification.Identity), accessSession(c))
		result(c, gin.H{"origin": target.Workbench, "session": target.Session, "challenge": target.Challenge}, err)
	})
	r.POST("/unlock", func(c *gin.Context) {
		c.Set(OperationKey, "解锁")
		var input struct {
			Proof string `json:"proof" binding:"required,max=4096"`
		}
		if !bind(c, &input) {
			return
		}
		until, err := h.service.Unlock(c.MustGet(IdentityKey).(*verification.Identity), accessSession(c), input.Proof)
		result(c, note_resp.UnlockResponse{ExpiresAt: until}, err)
	})
	r.POST("/lock", func(c *gin.Context) {
		c.Set(OperationKey, "锁定")
		h.service.Lock(accessSession(c))
		result(c, nil, nil)
	})
	r.GET("/:id/metadata", func(c *gin.Context) {
		c.Set(OperationKey, "读取笔记信息")
		user, id, _, ok := ids(c)
		if !ok {
			return
		}
		out, err := h.service.Metadata(c.Request.Context(), user, id)
		result(c, out, err)
	})
	r.GET("/:id", func(c *gin.Context) {
		c.Set(OperationKey, "读取笔记")
		user, id, session, ok := ids(c)
		if !ok {
			return
		}
		out, err := h.service.Detail(c.Request.Context(), user, id, session)
		result(c, out, err)
	})
	r.GET("/:id/revisions", func(c *gin.Context) {
		c.Set(OperationKey, "查询笔记历史")
		user, id, session, ok := ids(c)
		if !ok {
			return
		}
		out, err := h.service.Revisions(c.Request.Context(), user, id, session)
		result(c, out, err)
	})
	r.GET("/:id/revisions/:revision", func(c *gin.Context) {
		c.Set(OperationKey, "读取历史版本")
		user, id, session, ok := ids(c)
		if !ok {
			return
		}
		revision, err := note_domain.ParseID(c.Param("revision"))
		if err != nil {
			fail(c, err)
			return
		}
		out, err := h.service.Revision(c.Request.Context(), user, id, revision, session)
		result(c, out, err)
	})
	r.POST("/:id/revisions/:revision/restore", func(c *gin.Context) {
		c.Set(OperationKey, "还原历史版本")
		user, id, session, ok := ids(c)
		if !ok {
			return
		}
		revision, err := note_domain.ParseID(c.Param("revision"))
		if err != nil {
			fail(c, err)
			return
		}
		var input note_req.RestoreRevisionRequest
		if !bind(c, &input) {
			return
		}
		out, err := h.service.RestoreRevision(c.Request.Context(), user, id, revision, session, input.Version)
		result(c, out, err)
	})
}
