package assets

import (
	"github.com/gin-gonic/gin"
)

func (h *Router) directories(c *gin.Context) {
	v, e := h.service.Directories(c.Request.Context(), c.GetInt64(OwnerKey))
	finish(c, mapSlice(v, fromEntry), e)
}
