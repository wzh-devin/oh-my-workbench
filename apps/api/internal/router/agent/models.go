package agent

import (
	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	"github.com/gin-gonic/gin"
)

func (h *Router) listModels(c *gin.Context) {
	var providerID *int64
	if values, exists := c.Request.URL.Query()["providerId"]; exists {
		if len(values) != 1 {
			fail(c, agent_domain.ErrInvalid)
			return
		}
		id, ok := parseID(c, values[0])
		if !ok {
			return
		}
		providerID = &id
	}
	value, err := h.service.ListModels(c.Request.Context(), providerID)
	finish(c, value, err)
}

func (h *Router) getModel(c *gin.Context) {
	id, ok := parseID(c, c.Param("id"))
	if !ok {
		return
	}
	value, err := h.service.GetModel(c.Request.Context(), id)
	finish(c, value, err)
}

func (h *Router) saveModel(c *gin.Context) {
	var input agent_req.SaveModelRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.SaveModel(c.Request.Context(), input)
	finish(c, value, err)
}

func (h *Router) updateModel(c *gin.Context) {
	var input agent_req.UpdateModelRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.UpdateModel(c.Request.Context(), input)
	finish(c, value, err)
}

func (h *Router) testModel(c *gin.Context) {
	var input agent_req.TestModelRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.TestModel(c.Request.Context(), input)
	finish(c, value, err)
}

func (h *Router) deleteModels(c *gin.Context) {
	var input agent_req.DeleteBatchRequest
	if !read(c, &input) {
		return
	}
	finish(c, nil, h.service.DeleteModels(c.Request.Context(), input))
}
