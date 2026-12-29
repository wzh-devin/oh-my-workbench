package assets

import (
	"github.com/gin-gonic/gin"
)

func (h *Router) statistics(c *gin.Context) {
	v, e := h.service.Statistics(c.Request.Context(), c.GetInt64(OwnerKey))
	finish(c, fromStatistics(v), e)
}
