package app

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	agent_router "github.com/devin/oh-my-workbench/api/internal/router/agent"
	asset_router "github.com/devin/oh-my-workbench/api/internal/router/assets"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
	mail_router "github.com/devin/oh-my-workbench/api/internal/router/mail"
	note_router "github.com/devin/oh-my-workbench/api/internal/router/notes"
	settings_router "github.com/devin/oh-my-workbench/api/internal/router/settings"
	subapp_router "github.com/devin/oh-my-workbench/api/internal/router/subapp"
	todo_router "github.com/devin/oh-my-workbench/api/internal/router/todos"
	workbench_router "github.com/devin/oh-my-workbench/api/internal/router/workbench"
	agent_service "github.com/devin/oh-my-workbench/api/internal/service/agent"
	agent_chat "github.com/devin/oh-my-workbench/api/internal/service/agent/chat"
	asset_service "github.com/devin/oh-my-workbench/api/internal/service/assets"
	auth_service "github.com/devin/oh-my-workbench/api/internal/service/auth"
	"github.com/devin/oh-my-workbench/api/internal/service/gateway"
	mail_service "github.com/devin/oh-my-workbench/api/internal/service/mail"
	note_service "github.com/devin/oh-my-workbench/api/internal/service/notes"
	plugin_service "github.com/devin/oh-my-workbench/api/internal/service/plugin"
	settings_service "github.com/devin/oh-my-workbench/api/internal/service/settings"
	subapp_service "github.com/devin/oh-my-workbench/api/internal/service/subapp"
	todo_service "github.com/devin/oh-my-workbench/api/internal/service/todos"
	workbench_service "github.com/devin/oh-my-workbench/api/internal/service/workbench"
	workspace_service "github.com/devin/oh-my-workbench/api/internal/service/workspace"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

// legacyApps owns the workers that must stay paired with in-process routes until migration.
type legacyApps struct {
	mail   *mail_service.Service
	assets *asset_service.Service
}

// newRouter 复用同一组业务服务，装配受登录保护的 HTTP 和 Agent 入口。
func newRouter(repos *repository.Store, business *legacyApps, proxySettings *settings_service.ProxyService, systemSettings *settings_service.SystemService, signingKey string, agentService *agent_service.Service, chatService *agent_chat.Service, workspaceService *workspace_service.Service, pluginService *plugin_service.Service, subApps *subapp_service.Service, appGateway *gateway.Gateway) (*gin.Engine, error) {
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
	apps := []appaction.App{}
	if business != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		notes, err := note_service.NewService(ctx, repos, accountService)
		if err != nil {
			return nil, err
		}
		notes.SetAttachmentStore(business.assets)
		business.assets.SetVerifiers(accountService, notes)
		api.GET("/notes/health", func(c *gin.Context) {
			if !notes.Ready() {
				c.Status(http.StatusServiceUnavailable)
				return
			}
			c.Status(http.StatusNoContent)
		})
		todos := todo_service.NewService(repos)
		apps = append(apps, todos.AgentApp(), business.mail.AgentApp(), business.assets.AgentApp(), notes.AgentApp())
		note_router.NewRouter(notes).RegisterRoutes(api.Group("/notes", accountRouter.RequireSession))
		todo_router.NewRouter(todos).RegisterRoutes(api.Group("/todos", accountRouter.RequireSession))
		mail_router.NewRouter(business.mail).RegisterRoutes(api.Group("/mail", accountRouter.RequireSession))
		asset_router.NewRouter(business.assets).RegisterRoutes(api.Group("/assets", accountRouter.RequireSession))
		workbench_router.NewRouter(workbench_service.NewService(repos)).RegisterRoutes(api.Group("/workbench", accountRouter.RequireSession))
	}
	if err := chatService.RegisterApps(apps...); err != nil {
		return nil, err
	}
	accountRouter.LegacyApps = make([]string, 0, len(apps))
	for _, app := range apps {
		accountRouter.LegacyApps = append(accountRouter.LegacyApps, app.ID)
	}
	accountRouter.RegisterRoutes(api.Group("/auth"))
	if proxySettings != nil {
		settings_router.NewProxyRouter(proxySettings).RegisterRoutes(api.Group("/settings/proxies", accountRouter.RequireSession))
	}
	if systemSettings != nil {
		settings_router.NewSystemRouter(systemSettings).RegisterRoutes(api.Group("/settings/system", accountRouter.RequireSession))
	}
	return r, nil
}
