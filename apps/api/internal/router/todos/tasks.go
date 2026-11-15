package todos

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	todo_req "github.com/devin/oh-my-workbench/api/internal/domain/req/todos"
	todo_domain "github.com/devin/oh-my-workbench/api/internal/domain/todos"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
)

func read(c *gin.Context, input any) bool {
	limit := int64(64 << 10)
	if c.FullPath() == "/api/todos/import" {
		limit = 16 << 20
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(input) != nil || decoder.Decode(new(any)) != io.EOF {
		fail(c, todo_domain.ErrInvalid)
		return false
	}
	return true
}

func routeID(c *gin.Context) (int64, bool) {
	id, err := todo_domain.ParseID(c.Param("id"))
	if err != nil {
		fail(c, err)
		return 0, false
	}
	return id, true
}

func (h *Router) SaveList(c *gin.Context) {
	var input todo_req.ListRequest
	if !read(c, &input) {
		return
	}
	id, ok := mutationID(c, input.ID)
	if !ok {
		return
	}
	result, err := h.service.SaveList(c.Request.Context(), auth_router.CurrentUserID(c), id, input)
	finish(c, result, err)
}

func (h *Router) SaveTask(c *gin.Context) {
	var input todo_req.TaskRequest
	if !read(c, &input) {
		return
	}
	id, ok := mutationID(c, input.ID)
	if !ok {
		return
	}
	result, err := h.service.SaveTask(c.Request.Context(), auth_router.CurrentUserID(c), id, input)
	finish(c, result, err)
}

func (h *Router) Import(c *gin.Context) {
	var input todo_req.ImportRequest
	if !read(c, &input) {
		return
	}
	result, err := h.service.Import(c.Request.Context(), auth_router.CurrentUserID(c), input)
	finish(c, result, err)
}

// mutationID prevents an update from accidentally creating a new resource.
func mutationID(c *gin.Context, value string) (int64, bool) {
	if strings.HasSuffix(c.FullPath(), "/save") {
		if value != "" {
			fail(c, todo_domain.ErrInvalid)
			return 0, false
		}
		return 0, true
	}
	id, e := todo_domain.ParseID(value)
	if e != nil {
		fail(c, e)
		return 0, false
	}
	return id, true
}

func (h *Router) DeleteBatch(c *gin.Context) {
	var input todo_req.BatchRequest
	if !read(c, &input) {
		return
	}
	resource := strings.Split(strings.Trim(c.FullPath(), "/"), "/")
	finish(c, nil, h.service.DeleteBatch(c.Request.Context(), auth_router.CurrentUserID(c), resource[len(resource)-2], input.Items))
}
