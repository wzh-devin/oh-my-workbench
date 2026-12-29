package auth

import (
	"github.com/gin-gonic/gin"

	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	auth_service "github.com/devin/oh-my-workbench/api/internal/service/auth"
)

type Router struct {
	service *auth_service.Service
}

// NewRouter binds account and session routes.
func NewRouter(service *auth_service.Service) *Router {
	return &Router{service: service}
}

// RegisterRoutes mounts public login and authenticated profile endpoints.
func (h *Router) RegisterRoutes(r *gin.RouterGroup) {
	r.GET("/status", h.Status)
	r.POST("/login", h.Login)
	r.POST("/initSystemAdmin", h.InitSystemAdmin)
	r.GET("/me", h.RequireSession, logging.SensitiveBody, h.Me)
	r.POST("/profile", h.RequireSession, logging.SensitiveBody, h.SaveProfile)
	r.POST("/sso/:provider/start", h.StartLogin)
	r.GET("/sso/:provider/callback", h.Callback)
	r.POST("/logout", h.Logout)
}

// CurrentUserID 仅从 RequireSession 已验证的会话读取身份。
func CurrentUserID(c *gin.Context) int64 {
	return c.MustGet("auth.session").(auth_resp.SessionResponse).User.ID
}
