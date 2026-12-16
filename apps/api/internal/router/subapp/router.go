// Package subapp exposes the sub-app management API under /api/sub-apps.
package subapp

import (
	"errors"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"

	subapp_req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
	"github.com/devin/oh-my-workbench/api/internal/service/gateway"
	subapp_service "github.com/devin/oh-my-workbench/api/internal/service/subapp"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

// maxReleaseUpload bounds an uploaded release archive; extracted size is limited separately.
const maxReleaseUpload = 64 << 20

// Router serves the sub-app pages and the deploy wizard.
type Router struct {
	service *subapp_service.Service
	gateway *gateway.Gateway
}

// NewRouter creates the router.
func NewRouter(service *subapp_service.Service, gateway *gateway.Gateway) *Router {
	return &Router{service: service, gateway: gateway}
}

// Subdomain handles app traffic before matching workbench routes, keeping arbitrary response bodies out of logs.
func (h *Router) Subdomain(c *gin.Context) {
	if h.gateway.ServeApp(c.Writer, c.Request) {
		c.Set("logging.sensitive_body", true)
		c.Abort()
	}
}

// RegisterRoutes mounts the routes on a group that already requires a session.
func (h *Router) RegisterRoutes(group *gin.RouterGroup) {
	group.GET("", func(c *gin.Context) {
		value, err := h.service.List(c.Request.Context())
		finish(c, value, err)
	})
	group.POST("", func(c *gin.Context) {
		var input subapp_req.CreateAppRequest
		if bindJSON(c, &input) {
			value, err := h.service.Create(c.Request.Context(), auth_router.CurrentUserID(c), input)
			finish(c, value, err)
		}
	})
	group.GET("/authorize", func(c *gin.Context) {
		var input subapp_req.AuthorizeRequest
		if c.ShouldBindQuery(&input) != nil {
			fail(c, subapp_domain.ErrInvalid)
			return
		}
		target, err := h.gateway.Authorize(c.Request.Context(), auth_router.CurrentUserID(c), auth_router.CurrentSessionKey(c), input.App, input.Return)
		finish(c, gin.H{"url": target}, err)
	})
	app := group.Group("/:id")
	app.GET("", h.withApp(func(c *gin.Context, id int64) {
		value, err := h.service.Get(c.Request.Context(), id)
		finish(c, value, err)
	}))
	app.POST("/update", h.withApp(func(c *gin.Context, id int64) {
		var input subapp_req.UpdateAppRequest
		if bindJSON(c, &input) {
			value, err := h.service.Update(c.Request.Context(), id, input)
			finish(c, value, err)
		}
	}))
	app.POST("/stop", h.withApp(func(c *gin.Context, id int64) {
		value, err := h.service.SetStopped(c.Request.Context(), id, true)
		finish(c, value, err)
	}))
	app.POST("/start", h.withApp(func(c *gin.Context, id int64) {
		value, err := h.service.SetStopped(c.Request.Context(), id, false)
		finish(c, value, err)
	}))
	app.POST("/delete", h.withApp(func(c *gin.Context, id int64) {
		finish(c, gin.H{"ok": true}, h.service.Delete(c.Request.Context(), id))
	}))
	app.GET("/releases", h.withApp(func(c *gin.Context, id int64) {
		value, err := h.service.Releases(c.Request.Context(), id)
		finish(c, value, err)
	}))
	app.POST("/releases", h.withApp(func(c *gin.Context, id int64) {
		header, err := c.FormFile("file")
		if err != nil || header.Size > maxReleaseUpload {
			fail(c, subapp_domain.ErrArchiveTooLarge)
			return
		}
		file, err := header.Open()
		if err != nil {
			fail(c, subapp_domain.ErrArchiveInvalid)
			return
		}
		defer file.Close()
		data, err := io.ReadAll(io.LimitReader(file, maxReleaseUpload))
		if err != nil {
			fail(c, subapp_domain.ErrArchiveInvalid)
			return
		}
		value, err := h.service.Upload(c.Request.Context(), auth_router.CurrentUserID(c), id, data)
		finish(c, value, err)
	}))
	app.GET("/releases/:releaseId/draft", func(c *gin.Context) {
		var path subapp_req.ReleaseIDRequest
		if c.ShouldBindUri(&path) != nil {
			fail(c, subapp_domain.ErrInvalid)
			return
		}
		value, err := h.service.DeployDraft(c.Request.Context(), path.ID, path.ReleaseID)
		finish(c, value, err)
	})
	app.GET("/configs", h.withApp(func(c *gin.Context, id int64) {
		value, err := h.service.Configs(c.Request.Context(), id)
		finish(c, value, err)
	}))
	app.POST("/env/parse", logging.SensitiveBody, h.withApp(func(c *gin.Context, _ int64) {
		var input subapp_req.ParseEnvRequest
		if bindJSON(c, &input) {
			value, err := h.service.ParseEnv(input)
			finish(c, value, err)
		}
	}))
	app.POST("/database/test", logging.SensitiveBody, h.withApp(func(c *gin.Context, id int64) {
		var input subapp_req.TestDatabaseRequest
		if bindJSON(c, &input) {
			value, err := h.service.TestDatabase(c.Request.Context(), id, input)
			finish(c, value, err)
		}
	}))
	app.GET("/deployments", h.withApp(func(c *gin.Context, id int64) {
		value, err := h.service.Deployments(c.Request.Context(), id)
		finish(c, value, err)
	}))
	app.POST("/deployments", logging.SensitiveBody, h.withApp(func(c *gin.Context, id int64) {
		var input subapp_req.DeployRequest
		if bindJSON(c, &input) {
			value, err := h.service.Deploy(c.Request.Context(), auth_router.CurrentUserID(c), id, input)
			finish(c, value, err)
		}
	}))
	app.POST("/deployments/:deploymentId/rollback", func(c *gin.Context) {
		var path subapp_req.DeploymentIDRequest
		if c.ShouldBindUri(&path) != nil {
			fail(c, subapp_domain.ErrInvalid)
			return
		}
		value, err := h.service.Rollback(c.Request.Context(), auth_router.CurrentUserID(c), path.ID, path.DeploymentID)
		finish(c, value, err)
	})
	app.GET("/logs", h.withApp(func(c *gin.Context, id int64) {
		value, err := h.service.Logs(c.Request.Context(), id)
		finish(c, value, err)
	}))
	app.GET("/health", h.withApp(func(c *gin.Context, id int64) {
		value, err := h.service.Health(c.Request.Context(), id)
		finish(c, value, err)
	}))
	app.GET("/events", h.withApp(func(c *gin.Context, id int64) {
		var input subapp_req.EventsRequest
		if c.ShouldBindQuery(&input) != nil {
			fail(c, subapp_domain.ErrInvalid)
			return
		}
		value, err := h.service.Events(c.Request.Context(), id, input)
		finish(c, value, err)
	}))
}

// withApp parses :id before calling the handler.
func (h *Router) withApp(handler func(*gin.Context, int64)) gin.HandlerFunc {
	return func(c *gin.Context) {
		var path subapp_req.AppIDRequest
		if c.ShouldBindUri(&path) != nil {
			fail(c, subapp_domain.ErrInvalid)
			return
		}
		handler(c, path.ID)
	}
}

func bindJSON(c *gin.Context, into any) bool {
	if err := c.ShouldBindJSON(into); err != nil {
		fail(c, subapp_domain.ErrInvalid)
		return false
	}
	return true
}

func finish(c *gin.Context, value any, err error) {
	if err != nil {
		fail(c, err)
		return
	}
	response.Success(c, value)
}

// fail maps domain errors to HTTP statuses; anything else is logged and reported as unavailable.
func fail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, subapp_domain.ErrRuntimeUnavailable):
		response.Fail(c, http.StatusServiceUnavailable, err.Error())
	case errors.Is(err, subapp_domain.ErrNotFound):
		response.Fail(c, http.StatusNotFound, err.Error())
	case errors.Is(err, subapp_domain.ErrComponentsPending), errors.Is(err, subapp_domain.ErrConflict), errors.Is(err, subapp_domain.ErrSlugTaken):
		response.Fail(c, http.StatusConflict, err.Error())
	case errors.Is(err, subapp_domain.ErrArchiveTooLarge):
		response.Fail(c, http.StatusRequestEntityTooLarge, err.Error())
	case errors.Is(err, subapp_domain.ErrInvalid), errors.Is(err, subapp_domain.ErrSlugReserved), errors.Is(err, subapp_domain.ErrArchiveInvalid),
		errors.Is(err, subapp_domain.ErrManifestMissing), errors.Is(err, subapp_domain.ErrManifestInvalid), errors.Is(err, subapp_domain.ErrConfigIncomplete),
		errors.Is(err, subapp_domain.ErrDatabaseURL), errors.Is(err, subapp_domain.ErrDatabaseConnect), errors.Is(err, subapp_domain.ErrNotDeployed),
		errors.Is(err, subapp_domain.ErrGatewayDisabled):
		response.Fail(c, http.StatusBadRequest, err.Error())
	default:
		logging.Error(c.Request.Context(), "subapp.failed", err)
		response.Fail(c, http.StatusServiceUnavailable, "子应用服务暂不可用，请重试")
	}
}
