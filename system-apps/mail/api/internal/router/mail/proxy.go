package mail

import (
	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	"github.com/devin/oh-my-workbench-mail/api/internal/shared/response"
	"github.com/gin-gonic/gin"
)

// ProxySettings returns the current user's redacted configuration.
func (h *Router) ProxySettings(c *gin.Context) {
	settings, err := h.service.ProxySettings(c.Request.Context(), c.GetInt64(OwnerKey))
	if err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, settings)
}

// SaveProxySettings replaces a complete version of the routing preferences.
func (h *Router) SaveProxySettings(c *gin.Context) {
	var input mail_domain.ProxySettings
	if !bind(c, &input) {
		return
	}
	settings, err := h.service.SaveProxySettings(c.Request.Context(), c.GetInt64(OwnerKey), input)
	if err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, settings)
}

// TestProxy accepts a single draft route and reports handshake latency.
func (h *Router) TestProxy(c *gin.Context) {
	var input struct {
		Version int                    `json:"version"`
		Service string                 `json:"service"`
		Route   mail_domain.ProxyRoute `json:"route"`
	}
	if !bind(c, &input) {
		return
	}
	ms, err := h.service.TestProxy(c.Request.Context(), c.GetInt64(OwnerKey), input.Version, input.Service, input.Route)
	if err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, gin.H{"latencyMs": ms})
}
