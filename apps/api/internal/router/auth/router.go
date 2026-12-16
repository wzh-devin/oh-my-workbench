package auth

import (
	"github.com/gin-gonic/gin"

	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	auth_service "github.com/devin/oh-my-workbench/api/internal/service/auth"
)

type Router struct {
	service    *auth_service.Service
	LegacyApps []string
}

// NewRouter starts with an empty business catalog until application assembly.
func NewRouter(service *auth_service.Service) *Router {
	return &Router{service: service, LegacyApps: []string{}}
}

func (h *Router) RegisterRoutes(r *gin.RouterGroup) {
	r.GET("/status", h.Status)
	r.POST("/login", h.Login)
	r.POST("/initSystemAdmin", h.InitSystemAdmin)
	r.GET("/me", h.RequireSession, h.Me)
	r.POST("/logout", h.Logout)
}

// CurrentUserID 仅从 RequireSession 已验证的会话读取身份。
func CurrentUserID(c *gin.Context) int64 {
	return c.MustGet("auth.session").(auth_resp.SessionResponse).User.ID
}
