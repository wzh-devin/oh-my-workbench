package assets

import (
	"github.com/gin-gonic/gin"

	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
)

func (h *Router) statistics(c *gin.Context) {
	v, e := h.service.Statistics(c.Request.Context(), auth_router.CurrentUserID(c))
	finish(c, fromStatistics(v), e)
}
