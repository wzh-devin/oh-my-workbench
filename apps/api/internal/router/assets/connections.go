package assets

import (
	"github.com/gin-gonic/gin"

	asset_req "github.com/devin/oh-my-workbench/api/internal/domain/req/assets"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
)

func (h *Router) connections(c *gin.Context) {
	value, err := h.service.Connections(c.Request.Context(), auth_router.CurrentUserID(c))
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
	value, err := h.service.SaveConnection(c.Request.Context(), auth_router.CurrentUserID(c), id, input)
	finish(c, fromConnection(value), err)
}

func (h *Router) testConnection(c *gin.Context) {
	id, ok := routeID(c)
	if !ok {
		return
	}
	value, err := h.service.TestConnection(c.Request.Context(), auth_router.CurrentUserID(c), id)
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
	value, err := h.service.LockConnection(c.Request.Context(), auth_router.CurrentUserID(c), id, auth_router.CurrentSessionKey(c), input)
	finish(c, fromConnection(value), err)
}
