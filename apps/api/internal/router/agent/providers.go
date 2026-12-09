package agent

import (
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	"github.com/gin-gonic/gin"
)

func (h *Router) listProviders(c *gin.Context) {
	value, err := h.service.ListProviders(c.Request.Context())
	finish(c, value, err)
}

func (h *Router) getProvider(c *gin.Context) {
	id, ok := parseID(c, c.Param("id"))
	if !ok {
		return
	}
	value, err := h.service.GetProvider(c.Request.Context(), id)
	finish(c, value, err)
}

func (h *Router) saveProvider(c *gin.Context) {
	var input agent_req.SaveProviderRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.SaveProvider(c.Request.Context(), input)
	finish(c, value, err)
}

func (h *Router) updateProvider(c *gin.Context) {
	var input agent_req.UpdateProviderRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.UpdateProvider(c.Request.Context(), input)
	finish(c, value, err)
}

func (h *Router) testProvider(c *gin.Context) {
	var input agent_req.TestProviderRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.TestProvider(c.Request.Context(), input)
	finish(c, value, err)
}

func (h *Router) deleteProviders(c *gin.Context) {
	var input agent_req.DeleteBatchRequest
	if !read(c, &input) {
		return
	}
	finish(c, nil, h.service.DeleteProviders(c.Request.Context(), input))
}

func (h *Router) listCatalog(c *gin.Context) {
	id, ok := parseID(c, c.Param("id"))
	if !ok {
		return
	}
	value, err := h.service.ListCatalog(c.Request.Context(), id)
	finish(c, value, err)
}
