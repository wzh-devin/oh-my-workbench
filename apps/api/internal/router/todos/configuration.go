package todos

import (
	"github.com/gin-gonic/gin"

	todo_req "github.com/devin/oh-my-workbench/api/internal/domain/req/todos"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
)

func (h *Router) SaveView(c *gin.Context) {
	var input todo_req.ViewRequest
	if !read(c, &input) {
		return
	}
	id, ok := mutationID(c, input.ID)
	if !ok {
		return
	}
	result, err := h.service.SaveView(c.Request.Context(), auth_router.CurrentUserID(c), id, input)
	finish(c, result, err)
}

func (h *Router) SavePriorities(c *gin.Context) {
	var input todo_req.PrioritiesRequest
	if !read(c, &input) {
		return
	}
	result, err := h.service.SavePriorities(c.Request.Context(), auth_router.CurrentUserID(c), input)
	finish(c, result, err)
}
