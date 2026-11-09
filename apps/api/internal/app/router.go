package app

import (
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"

	agent_handler "github.com/devin/oh-my-workbench/api/internal/modules/agent/handler"
	assethandler "github.com/devin/oh-my-workbench/api/internal/modules/assets/handler"
	authhandler "github.com/devin/oh-my-workbench/api/internal/modules/auth/handler"
	mailhandler "github.com/devin/oh-my-workbench/api/internal/modules/mail/handler"
	notehandler "github.com/devin/oh-my-workbench/api/internal/modules/notes/handler"
	settingshandler "github.com/devin/oh-my-workbench/api/internal/modules/settings/handler"
	todohandler "github.com/devin/oh-my-workbench/api/internal/modules/todos/handler"
	workbenchhandler "github.com/devin/oh-my-workbench/api/internal/modules/workbench/handler"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

// newRouter 只注册中间件与路由，业务依赖统一由 newServices 创建。
func newRouter(services *Services) *gin.Engine {
	handler := authhandler.NewHandler(services.Auth)
	r := gin.New()
	r.Use(logging.HTTP())
	_ = r.SetTrustedProxies([]string{"127.0.0.1", "::1"})
	r.RemoteIPHeaders = []string{"X-Real-IP"}
	api := r.Group("/api", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		if c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead {
			origin := c.GetHeader("Origin")
			if origin != "" {
				parsed, err := url.Parse(origin)
				if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || !strings.EqualFold(parsed.Host, c.Request.Host) || parsed.User != nil {
					response.Fail(c, http.StatusForbidden, "请求来源无效")
					return
				}
			}
			if c.GetHeader("Sec-Fetch-Site") == "cross-site" {
				response.Fail(c, http.StatusForbidden, "请求来源无效")
				return
			}
		}
		c.Next()
	})
	handler.RegisterRoutes(api.Group("/auth"))
	handler.RegisterSecurityRoutes(api.Group("/account/security", handler.RequireSession))
	api.GET("/notes/health", func(c *gin.Context) {
		if !services.Notes.Ready() {
			c.Status(http.StatusServiceUnavailable)
			return
		}
		c.Status(http.StatusNoContent)
	})
	notehandler.NewHandler(services.Notes).RegisterRoutes(api.Group("/notes", handler.RequireSession))
	todoHandler := todohandler.NewHandler(services.Todos)
	todoHandler.RegisterRoutes(api.Group("/todos", handler.RequireSession))
	workbenchhandler.NewHandler(services.Workbench).RegisterRoutes(api.Group("/workbench", handler.RequireSession))
	mailhandler.NewHandler(services.Mail).RegisterRoutes(api.Group("/mail", handler.RequireSession))
	if services.Proxies != nil {
		settingshandler.NewProxyHandler(services.Proxies).RegisterRoutes(api.Group("/settings/proxies", handler.RequireSession))
	}
	if services.System != nil {
		settingshandler.NewSystemHandler(services.System).RegisterRoutes(api.Group("/settings/system", handler.RequireSession))
	}
	if services.Models != nil {
		settingshandler.NewModelsHandler(services.Models).RegisterRoutes(api.Group("/settings/models", handler.RequireSession))
	}
	if services.Assets != nil {
		assethandler.NewHandler(services.Assets).RegisterRoutes(api.Group("/assets", handler.RequireSession))
	}
	if services.Agent != nil {
		agent_handler.NewHandler(services.Agent).RegisterRoutes(
			api.Group("/agent", handler.RequireSession),
		)
	}
	return r
}
