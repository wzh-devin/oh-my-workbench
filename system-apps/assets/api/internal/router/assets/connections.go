package assets

import (
	"github.com/gin-gonic/gin"

	asset_domain "github.com/devin/oh-my-workbench-assets/api/internal/domain/assets"
	asset_req "github.com/devin/oh-my-workbench-assets/api/internal/domain/req/assets"
)

func (h *Router) connections(c *gin.Context) {
	value, err := h.service.Connections(c.Request.Context(), c.GetInt64(OwnerKey))
	finish(c, mapSlice(value, fromConnection), err)
}

func (h *Router) saveConnection(c *gin.Context) {
	var input asset_req.SaveConnectionRequest
	if !read(c, &input) {
		return
	}
	id, ok := mutationID(c, input.ID)
	if !ok {
		return
	}
	value, err := h.service.SaveConnection(c.Request.Context(), c.GetInt64(OwnerKey), id, input)
	finish(c, fromConnection(value), err)
}

// testConnection accepts an optional read-only refresh for a previously verified connection.
func (h *Router) testConnection(c *gin.Context) {
	id, ok := routeID(c)
	if !ok {
		return
	}
	mode := c.Query("bucketOnly")
	if mode != "" && mode != "1" {
		fail(c, asset_domain.ErrInvalid)
		return
	}
	value, err := h.service.TestConnection(c.Request.Context(), c.GetInt64(OwnerKey), id, mode == "1")
	finish(c, fromConnection(value), err)
}

// lockConnection switches a storage lock; removing it needs the session's unlock lease.
func (h *Router) lockConnection(c *gin.Context) {
	id, ok := routeID(c)
	if !ok {
		return
	}
	var input asset_req.LockRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.LockConnection(c.Request.Context(), c.GetInt64(OwnerKey), id, c.GetString(SessionKey), input)
	finish(c, fromConnection(value), err)
}
