package agent

import (
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	"github.com/gin-gonic/gin"
)

// startCodexLogin only returns the device information intended for the browser.
func (h *Router) startCodexLogin(c *gin.Context) {
	var input agent_req.StartCodexLoginRequest
	if !read(c, &input) {
		return
	}
	c.Header("Cache-Control", "no-store")
	owner := c.MustGet("auth.session").(auth_resp.SessionResponse).User.ID
	value, err := h.service.StartCodexLogin(c.Request.Context(), owner, input)
	finish(c, value, err)
}

// pollCodexLogin keeps the code exchange and token storage on the server.
func (h *Router) pollCodexLogin(c *gin.Context) {
	var input agent_req.PollCodexLoginRequest
	if !read(c, &input) {
		return
	}
	c.Header("Cache-Control", "no-store")
	owner := c.MustGet("auth.session").(auth_resp.SessionResponse).User.ID
	value, err := h.service.PollCodexLogin(c.Request.Context(), owner, input.FlowID)
	finish(c, value, err)
}
