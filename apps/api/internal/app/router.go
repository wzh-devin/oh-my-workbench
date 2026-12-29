package app

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	agent_router "github.com/devin/oh-my-workbench/api/internal/router/agent"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
	settings_router "github.com/devin/oh-my-workbench/api/internal/router/settings"
	subapp_router "github.com/devin/oh-my-workbench/api/internal/router/subapp"
	workbench_router "github.com/devin/oh-my-workbench/api/internal/router/workbench"
	agent_service "github.com/devin/oh-my-workbench/api/internal/service/agent"
	agent_chat "github.com/devin/oh-my-workbench/api/internal/service/agent/chat"
	auth_service "github.com/devin/oh-my-workbench/api/internal/service/auth"
	"github.com/devin/oh-my-workbench/api/internal/service/gateway"
	plugin_service "github.com/devin/oh-my-workbench/api/internal/service/plugin"
	settings_service "github.com/devin/oh-my-workbench/api/internal/service/settings"
	subapp_service "github.com/devin/oh-my-workbench/api/internal/service/subapp"
	workbench_service "github.com/devin/oh-my-workbench/api/internal/service/workbench"
	workspace_service "github.com/devin/oh-my-workbench/api/internal/service/workspace"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

// newRouter mounts platform routes and connects chat to granted operations and app monitoring.
func newRouter(repos *repository.Store, proxySettings *settings_service.ProxyService, signingKey string, agentService *agent_service.Service, chatService *agent_chat.Service, workspaceService *workspace_service.Service, pluginService *plugin_service.Service, subApps *subapp_service.Service, appGateway *gateway.Gateway) *gin.Engine {
	accountService := auth_service.NewService(repos, signingKey)
	accountRouter := auth_router.NewRouter(accountService)
	r := gin.New()
	r.Use(logging.HTTP())
	_ = r.SetTrustedProxies([]string{"127.0.0.1", "::1"})
	r.RemoteIPHeaders = []string{"X-Real-IP"}
	// App subdomains are answered by the gateway before any workbench route can match.
	appRouter := subapp_router.NewRouter(subApps, appGateway)
	r.Use(appRouter.Subdomain)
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
	api.GET("/health", func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
		defer cancel()
		if err := repos.Ready(ctx); err != nil {
			c.Status(http.StatusServiceUnavailable)
			return
		}
		c.Status(http.StatusNoContent)
	})
	agent_router.NewRouter(agentService).RegisterRoutes(api.Group("/agent", accountRouter.RequireSession))
	agent_router.NewChatRouter(chatService).RegisterRoutes(api.Group("/agent", accountRouter.RequireSession))
	if workspaceService != nil {
		agent_router.NewWorkspaceRouter(workspaceService).RegisterRoutes(api.Group("/agent", accountRouter.RequireSession))
	}
	if pluginService != nil {
		agent_router.NewPluginRouter(pluginService).RegisterRoutes(api.Group("/agent", accountRouter.RequireSession))
	}
	appRouter.RegisterRoutes(api.Group("/sub-apps", accountRouter.RequireSession))
	accountRouter.RegisterSecurityRoutes(api.Group("/account/security", accountRouter.RequireSession))
	accountRouter.RegisterVerificationRoutes(api.Group("/account/security/verify", accountRouter.RequireSession), appGateway)

	dashboard := workbench_service.NewService(repos, subApps.PublishedApps)
	workbench_router.NewRouter(dashboard).RegisterRoutes(api.Group("/workbench", accountRouter.RequireSession))
	chatService.PublishedApps = subApps.PublishedApps
	chatService.AppSummaries = subApps.List
	chatService.InspectApps = subApps.InspectionAction
	chatService.CreateApp = subApps.CreationAction
	chatService.PublishApp = subApps.PublicationAction
	chatService.ManageApps = subApps.ManagementAction
	accountRouter.RegisterRoutes(api.Group("/auth"))
	if proxySettings != nil {
		settings_router.NewProxyRouter(proxySettings).RegisterRoutes(api.Group("/settings/proxies", accountRouter.RequireSession))
	}
	return r
}
