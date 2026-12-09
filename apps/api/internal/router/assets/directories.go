package assets

import (
	"github.com/gin-gonic/gin"

	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
)

func (h *Router) directories(c *gin.Context) {
	v, e := h.service.Directories(c.Request.Context(), auth_router.CurrentUserID(c))
	finish(c, mapSlice(v, fromEntry), e)
}
