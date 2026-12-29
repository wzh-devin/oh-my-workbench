package assets

import (
	"strings"

	"github.com/gin-gonic/gin"

	asset_domain "github.com/devin/oh-my-workbench-assets/api/internal/domain/assets"
	asset_req "github.com/devin/oh-my-workbench-assets/api/internal/domain/req/assets"
)

// page keeps directory, view and nested filters in one bounded JSON request.
func (h *Router) page(c *gin.Context) {
	input := asset_req.EntryPageRequest{Page: 1, PageSize: 50}
	if !read(c, &input) {
		return
	}
	if input.Page < 1 || input.Page > 1000000 {
		fail(c, asset_domain.ErrInvalid)
		return
	}
	input.Page--
	value, err := h.service.Query(c.Request.Context(), c.GetInt64(OwnerKey), input)
	finish(c, fromQueryResult(value), err)
}

func (h *Router) saveEntry(c *gin.Context) {
	var input asset_req.SaveEntryRequest
	if !read(c, &input) {
		return
	}
	id, ok := mutationID(c, input.ID)
	if !ok {
		return
	}
	value, err := h.service.SaveEntry(c.Request.Context(), c.GetInt64(OwnerKey), id, input)
	finish(c, fromEntry(value), err)
}

func (h *Router) entry(c *gin.Context) {
	value, err := h.service.Entry(c.Request.Context(), c.GetInt64(OwnerKey), c.Param("id"))
	finish(c, fromEntry(value), err)
}

func (h *Router) batch(c *gin.Context) {
	var input asset_req.BatchRequest
	if !read(c, &input) {
		return
	}
	action := strings.TrimSuffix(c.FullPath()[strings.LastIndex(c.FullPath(), "/")+1:], "Batch")
	if input.Action != "" && input.Action != action {
		fail(c, asset_domain.ErrInvalid)
		return
	}
	input.Action = action
	value, err := h.service.Batch(c.Request.Context(), c.GetInt64(OwnerKey), input)
	finish(c, fromOperation(value), err)
}

// lockEntry switches a folder or file lock; removing it needs the session's unlock lease.
func (h *Router) lockEntry(c *gin.Context) {
	id, ok := routeID(c)
	if !ok {
		return
	}
	var input asset_req.LockRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.LockEntry(c.Request.Context(), c.GetInt64(OwnerKey), id, c.GetString(SessionKey), input)
	finish(c, fromEntry(value), err)
}
