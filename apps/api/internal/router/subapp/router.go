// Package subapp exposes the sub-app management API under /api/sub-apps.
package subapp

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"
	strict_json "sigs.k8s.io/json"

	subapp_req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/buildsandbox"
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

// RegisterRoutes mounts application management and runtime logs on a session-protected group.
func (h *Router) RegisterRoutes(group *gin.RouterGroup) {
	group.GET("/catalog", func(c *gin.Context) { items, err := h.service.Catalog(c.Request.Context()); finish(c, items, err) })
	group.POST("/catalog/:key/install", func(c *gin.Context) {
		var input subapp_req.InstallRequest
		if bindJSON(c, &input) {
			entry, err := h.service.Install(c.Request.Context(), auth_router.CurrentUserID(c), c.Param("key"), input.Digest)
			finish(c, entry, err)
		}
	})
	group.GET("/market", func(c *gin.Context) {
		items, err := h.service.Installed(c.Request.Context(), false)
		finish(c, items, err)
	})
	group.GET("/monitor", func(c *gin.Context) {
		value, err := h.service.Monitor(c.Request.Context())
		finish(c, value, err)
	})
	group.GET("/navigation", func(c *gin.Context) {
		items, err := h.service.Installed(c.Request.Context(), true)
		finish(c, items, err)
	})
	group.POST("/market/:key/prepare", func(c *gin.Context) {
		var input subapp_req.PrepareSystemRequest
		// Marketplace activation sends no body and uses the next automatic version.
		if c.Request.ContentLength != 0 && !bindJSON(c, &input) {
			return
		}
		entry, err := h.service.PrepareSystem(c.Request.Context(), auth_router.CurrentUserID(c), c.Param("key"), input.ReleaseVersion)
		finish(c, entry, err)
	})
	group.POST("/market/:key", func(c *gin.Context) {
		var input subapp_req.SetEnabledRequest
		if !bindJSON(c, &input) {
			return
		}
		if err := h.service.SetEnabled(c.Request.Context(), c.Param("key"), *input.Enabled); err != nil {
			fail(c, err)
			return
		}
		items, err := h.service.Installed(c.Request.Context(), false)
		finish(c, items, err)
	})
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
		target, err := h.gateway.Authorize(c.Request.Context(), auth_router.CurrentUserID(c), auth_router.CurrentSessionKey(c), input.App, input.Return, input.Installation)
		finish(c, gin.H{"url": target}, err)
	})
	app := group.Group("/:id")
	app.GET("", h.withApp(func(c *gin.Context, id int64) {
		value, err := h.service.Get(c.Request.Context(), id)
		finish(c, value, err)
	}))
	app.POST("/project", h.withApp(func(c *gin.Context, id int64) {
		c.Set("logging.sensitive_body", true)
		var input subapp_req.ProjectRequest
		if bindJSON(c, &input) {
			finish(c, gin.H{"ok": true}, h.service.SaveProject(c.Request.Context(), id, input))
		}
	}))
	app.POST("/build", h.withApp(h.build))
	app.PUT("/source", logging.SensitiveBody, h.withApp(func(c *gin.Context, id int64) {
		var in subapp_req.SourceRequest
		if bindJSON(c, &in) {
			finish(c, gin.H{"ok": true}, h.service.SaveSource(c.Request.Context(), id, in))
		}
	}))
	app.POST("/source/check", h.withApp(func(c *gin.Context, id int64) {
		var in subapp_req.SourcePreviewRequest
		if bindJSON(c, &in) {
			revision, err := h.service.CheckSource(c.Request.Context(), id, in.Version)
			finish(c, gin.H{"revision": revision}, err)
		}
	}))
	app.POST("/source/draft", h.withApp(func(c *gin.Context, id int64) {
		var in subapp_req.SourcePreviewRequest
		if bindJSON(c, &in) {
			draft, err := h.service.BuildDraft(c.Request.Context(), id, in.Version)
			finish(c, draft, err)
		}
	}))
	app.POST("/source/build", logging.SensitiveBody, h.withApp(func(c *gin.Context, id int64) {
		var in subapp_req.ContainerBuildRequest
		if bindJSON(c, &in) {
			build, err := h.service.StartBuild(c.Request.Context(), auth_router.CurrentUserID(c), id, in)
			finish(c, build, err)
		}
	}))
	app.GET("/source/builds", h.withApp(func(c *gin.Context, id int64) {
		rows, err := h.service.Builds(c.Request.Context(), id)
		finish(c, rows, err)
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
		value, err := h.service.Upload(c.Request.Context(), auth_router.CurrentUserID(c), id, data, c.PostForm("releaseVersion"))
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
	app.POST("/configs", logging.SensitiveBody, h.withApp(func(c *gin.Context, id int64) {
		var input subapp_req.SaveConfigRequest
		if bindJSON(c, &input) {
			value, err := h.service.SaveConfig(c.Request.Context(), auth_router.CurrentUserID(c), id, input)
			finish(c, value, err)
		}
	}))
	app.PUT("/permissions", h.withApp(func(c *gin.Context, id int64) {
		var input subapp_req.PermissionRequest
		if bindJSON(c, &input) {
			value, err := h.service.ApplyPermissions(c.Request.Context(), auth_router.CurrentUserID(c), id, input)
			finish(c, value, err)
		}
	}))
	app.POST("/deployments", logging.SensitiveBody, h.withApp(func(c *gin.Context, id int64) {
		c.Header("Cache-Control", "no-store")
		var input subapp_req.PublishRequest
		if bindJSON(c, &input) {
			d, err := h.service.Publish(c.Request.Context(), auth_router.CurrentUserID(c), id, input)
			finish(c, d, err)
		}
	}))
	app.GET("/deployments", logging.SensitiveBody, h.withApp(func(c *gin.Context, id int64) {
		c.Header("Cache-Control", "no-store")
		value, err := h.service.Deployments(c.Request.Context(), id)
		finish(c, value, err)
	}))
	app.GET("/health", h.withApp(func(c *gin.Context, id int64) {
		value, err := h.service.Health(c.Request.Context(), id)
		finish(c, value, err)
	}))
	app.GET("/logs", logging.SensitiveBody, h.withApp(func(c *gin.Context, id int64) {
		c.Header("Cache-Control", "no-store")
		value, err := h.service.Logs(c.Request.Context(), id)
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

// bindJSON rejects duplicate, unknown and incorrectly cased fields before DTO validation.
func bindJSON(c *gin.Context, into any) bool {
	raw, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 4<<20))
	if err != nil {
		fail(c, subapp_domain.ErrInvalid)
		return false
	}
	issues, err := strict_json.UnmarshalStrict(raw, into)
	if err != nil || len(issues) > 0 || binding.Validator.ValidateStruct(into) != nil {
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
	case errors.Is(err, subapp_domain.ErrCatalog), errors.Is(err, subapp_domain.ErrDraining):
		response.Fail(c, http.StatusServiceUnavailable, err.Error())
	case errors.Is(err, subapp_domain.ErrNotFound):
		response.Fail(c, http.StatusNotFound, err.Error())
	case errors.Is(err, subapp_domain.ErrComponentsPending), errors.Is(err, subapp_domain.ErrConflict), errors.Is(err, subapp_domain.ErrSlugTaken), errors.Is(err, subapp_domain.ErrVersionTaken):
		response.Fail(c, http.StatusConflict, err.Error())
	case errors.Is(err, subapp_domain.ErrArchiveTooLarge):
		response.Fail(c, http.StatusRequestEntityTooLarge, err.Error())
	case errors.Is(err, subapp_domain.ErrInvalid), errors.Is(err, subapp_domain.ErrSlugReserved), errors.Is(err, subapp_domain.ErrArchiveInvalid),
		errors.Is(err, subapp_domain.ErrManifestMissing), errors.Is(err, subapp_domain.ErrManifestInvalid), errors.Is(err, subapp_domain.ErrConfigIncomplete),
		errors.Is(err, subapp_domain.ErrNotDeployed),
		errors.Is(err, subapp_domain.ErrGatewayDisabled):
		response.Fail(c, http.StatusBadRequest, err.Error())
	default:
		logging.Error(c.Request.Context(), "subapp.failed", err)
		response.Fail(c, http.StatusServiceUnavailable, "子应用服务暂不可用，请重试")
	}
}

// build streams progress without buffering logs. Only a final release frame confirms registration.
func (h *Router) build(c *gin.Context, id int64) {
	var input subapp_req.BuildRequest
	if !bindJSON(c, &input) {
		return
	}
	c.Set("logging.sensitive_body", true)
	c.Header("Content-Type", "application/x-ndjson")
	c.Header("Cache-Control", "no-store")
	c.Header("X-Accel-Buffering", "no")
	encode := json.NewEncoder(c.Writer)
	emit := func(kind, data string) error {
		if err := encode.Encode(gin.H{"type": kind, "data": data}); err != nil {
			return err
		}
		c.Writer.Flush()
		return nil
	}
	release, err := h.service.Build(c.Request.Context(), auth_router.CurrentUserID(c), id, input, emit)
	if err != nil {
		message := "构建失败，请检查节点镜像、资源和产物路径"
		var failure *buildsandbox.Failure
		switch {
		case errors.As(err, &failure):
			message = failure.Message
		case errors.Is(err, subapp_domain.ErrInvalid), errors.Is(err, subapp_domain.ErrManifestMissing), errors.Is(err, subapp_domain.ErrArchiveTooLarge), errors.Is(err, subapp_domain.ErrArchiveInvalid), errors.Is(err, subapp_domain.ErrConflict), errors.Is(err, subapp_domain.ErrVersionTaken):
			message = err.Error()
		default:
			logging.Error(c.Request.Context(), "subapp.build", err)
		}
		if err := emit("error", message); err != nil {
			logging.Error(c.Request.Context(), "subapp.build.send", err)
		}
		return
	}
	if err := encode.Encode(gin.H{"type": "release", "release": release}); err != nil {
		logging.Error(c.Request.Context(), "subapp.build.send", err)
	}
}
