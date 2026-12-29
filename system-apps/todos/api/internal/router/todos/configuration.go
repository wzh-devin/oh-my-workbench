package todos

import (
	"github.com/gin-gonic/gin"

	todo_req "github.com/devin/oh-my-workbench-todos/api/internal/domain/req/todos"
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
	result, err := h.service.SaveView(c.Request.Context(), c.GetInt64(OwnerKey), id, input)
	finish(c, result, err)
}

func (h *Router) SavePriorities(c *gin.Context) {
	var input todo_req.PrioritiesRequest
	if !read(c, &input) {
		return
	}
	result, err := h.service.SavePriorities(c.Request.Context(), c.GetInt64(OwnerKey), input)
	finish(c, result, err)
}
