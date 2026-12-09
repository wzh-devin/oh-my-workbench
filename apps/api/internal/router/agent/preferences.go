package agent

import (
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	"github.com/gin-gonic/gin"
)

func (h *Router) getPreferences(c *gin.Context) {
	value, err := h.service.GetPreferences(c.Request.Context())
	finish(c, value, err)
}

func (h *Router) savePreferences(c *gin.Context) {
	var input agent_req.SavePreferencesRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.SavePreferences(c.Request.Context(), input)
	finish(c, value, err)
}
