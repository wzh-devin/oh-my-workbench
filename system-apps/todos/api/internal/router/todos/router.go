package todos

import (
	"errors"

	"github.com/gin-gonic/gin"

	todo_domain "github.com/devin/oh-my-workbench-todos/api/internal/domain/todos"
	todo_service "github.com/devin/oh-my-workbench-todos/api/internal/service/todos"
	"github.com/devin/oh-my-workbench-todos/api/internal/shared/response"
	"log/slog"
)

const OwnerKey = "owner"

type Router struct{ service *todo_service.Service }

func NewRouter(service *todo_service.Service) *Router { return &Router{service} }

func fail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, todo_domain.ErrInvalid), errors.Is(err, todo_domain.ErrRule):
		response.Fail(c, 400, err.Error())
	case errors.Is(err, todo_domain.ErrNotFound):
		response.Fail(c, 404, err.Error())
	case errors.Is(err, todo_domain.ErrConflict), errors.Is(err, todo_domain.ErrListName), errors.Is(err, todo_domain.ErrViewName), errors.Is(err, todo_domain.ErrLastView), errors.Is(err, todo_domain.ErrViewLimit):
		response.Fail(c, 409, err.Error())
	default:
		slog.ErrorContext(c.Request.Context(), "todo request failed", "error", err)
		response.Fail(c, 503, "待办服务暂不可用，请重试")
	}
}

func finish(c *gin.Context, value any, err error) {
	if err != nil {
		fail(c, err)
	} else {
		response.Success(c, value)
	}
}

func (h *Router) RegisterRoutes(r *gin.RouterGroup) {
	r.GET("/lists", h.Lists)
	r.GET("/views", h.Views)
	r.GET("/priorities", h.Priorities)
	r.GET("/counts", h.Counts)
	r.POST("/tasks/page", h.Page)
	r.GET("/tasks/:id", h.Task)
	r.POST("/import", h.Import)
	r.POST("/priorities/update", h.SavePriorities)
	r.POST("/views/save", h.SaveView)
	r.POST("/views/update", h.SaveView)
	r.POST("/views/deleteBatch", h.DeleteBatch)
	r.POST("/lists/save", h.SaveList)
	r.POST("/lists/update", h.SaveList)
	r.POST("/lists/deleteBatch", h.DeleteBatch)
	r.POST("/tasks/save", h.SaveTask)
	r.POST("/tasks/update", h.SaveTask)
	r.POST("/tasks/deleteBatch", h.DeleteBatch)
}
