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
	todo_router "github.com/devin/oh-my-workbench/api/internal/router/todos"
	workbench_router "github.com/devin/oh-my-workbench/api/internal/router/workbench"
	agent_service "github.com/devin/oh-my-workbench/api/internal/service/agent"
	agent_chat "github.com/devin/oh-my-workbench/api/internal/service/agent/chat"
	asset_service "github.com/devin/oh-my-workbench/api/internal/service/assets"
	auth_service "github.com/devin/oh-my-workbench/api/internal/service/auth"
	mail_service "github.com/devin/oh-my-workbench/api/internal/service/mail"
	note_service "github.com/devin/oh-my-workbench/api/internal/service/notes"
	plugin_service "github.com/devin/oh-my-workbench/api/internal/service/plugin"
	settings_service "github.com/devin/oh-my-workbench/api/internal/service/settings"
	todo_service "github.com/devin/oh-my-workbench/api/internal/service/todos"
	workbench_service "github.com/devin/oh-my-workbench/api/internal/service/workbench"
	workspace_service "github.com/devin/oh-my-workbench/api/internal/service/workspace"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

// newRouter 复用同一组业务服务，装配受登录保护的 HTTP 和 Agent 入口。
func newRouter(repos *repository.Store, mailService *mail_service.Service, proxySettings *settings_service.ProxyService, systemSettings *settings_service.SystemService, signingKey string, agentService *agent_service.Service, chatService *agent_chat.Service, workspaceService *workspace_service.Service, pluginService *plugin_service.Service, assetServices ...*asset_service.Service) (*gin.Engine, error) {
	accountService := auth_service.NewService(repos, signingKey)
	accountRouter := auth_router.NewRouter(accountService)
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
	accountRouter.RegisterRoutes(api.Group("/auth"))
	agent_router.NewRouter(agentService).RegisterRoutes(api.Group("/agent", accountRouter.RequireSession))
	agent_router.NewChatRouter(chatService).RegisterRoutes(api.Group("/agent", accountRouter.RequireSession))
	if workspaceService != nil {
		agent_router.NewWorkspaceRouter(workspaceService).RegisterRoutes(api.Group("/agent", accountRouter.RequireSession))
	}
	if pluginService != nil {
		agent_router.NewPluginRouter(pluginService).RegisterRoutes(api.Group("/agent", accountRouter.RequireSession))
	}
	accountRouter.RegisterSecurityRoutes(api.Group("/account/security", accountRouter.RequireSession))
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	noteService, err := note_service.NewService(ctx, repos, accountService)
	if err != nil {
		return nil, err
	}
	if len(assetServices) > 0 && assetServices[0] != nil {
		noteService.SetAttachmentStore(assetServices[0])
		assetServices[0].SetVerifiers(accountService, noteService)
	}
	api.GET("/notes/health", func(c *gin.Context) {
		if !noteService.Ready() {
			c.Status(http.StatusServiceUnavailable)
			return
		}
		c.Status(http.StatusNoContent)
	})
	note_router.NewRouter(noteService).RegisterRoutes(api.Group("/notes", accountRouter.RequireSession))
	todos := todo_service.NewService(repos)
	apps := []appaction.App{todos.AgentApp(), mailService.AgentApp()}
	if len(assetServices) > 0 && assetServices[0] != nil {
		apps = append(apps, assetServices[0].AgentApp())
	}
	apps = append(apps, noteService.AgentApp())
	if err := chatService.RegisterApps(apps...); err != nil {
		return nil, err
	}
	todoRouter := todo_router.NewRouter(todos)
	todoRouter.RegisterRoutes(api.Group("/todos", accountRouter.RequireSession))
	workbench_router.NewRouter(workbench_service.NewService(repos)).RegisterRoutes(api.Group("/workbench", accountRouter.RequireSession))
	mail_router.NewRouter(mailService).RegisterRoutes(api.Group("/mail", accountRouter.RequireSession))
	if proxySettings != nil {
		settings_router.NewProxyRouter(proxySettings).RegisterRoutes(api.Group("/settings/proxies", accountRouter.RequireSession))
	}
	if systemSettings != nil {
		settings_router.NewSystemRouter(systemSettings).RegisterRoutes(api.Group("/settings/system", accountRouter.RequireSession))
	}
	if len(assetServices) > 0 {
		asset_router.NewRouter(assetServices[0]).RegisterRoutes(api.Group("/assets", accountRouter.RequireSession))
	}
	return r, nil
}
