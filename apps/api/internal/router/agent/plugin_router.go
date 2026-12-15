package agent

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	plugin_service "github.com/devin/oh-my-workbench/api/internal/service/plugin"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

// maxUploadBytes bounds an uploaded package ZIP; the extracted size is limited separately.
const maxUploadBytes = 32 << 20

// PluginRouter exposes plugin management to administrators and the toolset list to the composer.
type PluginRouter struct{ service *plugin_service.Service }

// NewPluginRouter creates the plugin router.
func NewPluginRouter(service *plugin_service.Service) *PluginRouter {
	return &PluginRouter{service: service}
}

// RegisterRoutes mounts /plugins for administrators and /chat/extensions for any signed-in user.
func (h *PluginRouter) RegisterRoutes(group *gin.RouterGroup) {
	group.GET("/chat/extensions", func(c *gin.Context) {
		value, err := h.service.ChatExtensions(c.Request.Context())
		h.finish(c, value, err)
	})
	plugins := group.Group("/plugins", logging.SensitiveBody, requireAdmin)
	plugins.GET("/sources", func(c *gin.Context) {
		value, err := h.service.Sources(c.Request.Context())
		h.finish(c, value, err)
	})
	plugins.POST("/sources", func(c *gin.Context) {
		var input agent_req.PluginSourceRequest
		if h.read(c, &input) {
			value, err := h.service.AddSource(c.Request.Context(), userID(c), input)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/github", func(c *gin.Context) {
		var input agent_req.PluginGitHubRequest
		if h.read(c, &input) {
			value, err := h.service.AddFromGitHub(c.Request.Context(), userID(c), input)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/sources/:id/refresh", func(c *gin.Context) {
		if id, ok := h.id(c); ok {
			value, err := h.service.RefreshSource(c.Request.Context(), userID(c), id)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/sources/:id/remove", func(c *gin.Context) {
		if id, ok := h.id(c); ok {
			h.finish(c, gin.H{"ok": true}, h.service.RemoveSource(c.Request.Context(), id))
		}
	})
	plugins.GET("/catalog", func(c *gin.Context) {
		var input agent_req.PluginCatalogRequest
		if c.ShouldBindQuery(&input) != nil {
			h.fail(c, plugin_domain.ErrInvalid)
			return
		}
		value, err := h.service.Catalog(c.Request.Context(), input)
		h.finish(c, value, err)
	})
	plugins.POST("/previews", func(c *gin.Context) {
		var input agent_req.PluginPreviewRequest
		if h.read(c, &input) {
			value, err := h.service.Preview(c.Request.Context(), userID(c), input)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/previews/upload", func(c *gin.Context) {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxUploadBytes+1<<20)
		header, err := c.FormFile("file")
		formatName := c.PostForm("format")
		if err != nil || header.Size > maxUploadBytes || (formatName != "" && formatName != plugin_domain.FormatClaude && formatName != plugin_domain.FormatCodex && formatName != plugin_domain.FormatGeneric && formatName != plugin_domain.FormatSkill) {
			h.fail(c, plugin_domain.ErrInvalid)
			return
		}
		file, err := header.Open()
		if err != nil {
			h.fail(c, plugin_domain.ErrInvalid)
			return
		}
		defer file.Close()
		data, err := io.ReadAll(io.LimitReader(file, maxUploadBytes+1))
		if err != nil || len(data) > maxUploadBytes {
			h.fail(c, plugin_domain.ErrPackageTooLarge)
			return
		}
		value, err := h.service.PreviewUpload(c.Request.Context(), header.Filename, data, formatName)
		h.finish(c, value, err)
	})
	plugins.POST("/previews/:previewId/discard", func(c *gin.Context) {
		h.finish(c, gin.H{"ok": true}, h.service.DiscardPreview(c.Request.Context(), c.Param("previewId")))
	})
	plugins.POST("/installs", func(c *gin.Context) {
		var input agent_req.PluginInstallRequest
		if h.read(c, &input) {
			value, err := h.service.Install(c.Request.Context(), input)
			h.finish(c, value, err)
		}
	})
	plugins.GET("/installs", func(c *gin.Context) {
		value, err := h.service.Installs(c.Request.Context())
		h.finish(c, value, err)
	})
	plugins.GET("/installs/:id", func(c *gin.Context) {
		if id, ok := h.id(c); ok {
			value, err := h.service.InstallDetail(c.Request.Context(), id)
			h.finish(c, value, err)
		}
	})
	plugins.GET("/installs/:id/skill", func(c *gin.Context) {
		var input agent_req.PluginSkillReadRequest
		id, ok := h.id(c)
		if ok && c.ShouldBindQuery(&input) == nil {
			value, err := h.service.SkillContent(c.Request.Context(), id, input.Name)
			h.finish(c, value, err)
		} else if ok {
			h.fail(c, plugin_domain.ErrInvalid)
		}
	})
	plugins.POST("/installs/:id/configure", func(c *gin.Context) {
		var input agent_req.PluginConfigureRequest
		if id, ok := h.id(c); ok && h.read(c, &input) {
			value, err := h.service.Configure(c.Request.Context(), id, input)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/installs/:id/rollback", func(c *gin.Context) {
		var input agent_req.PluginVersionRequest
		if id, ok := h.id(c); ok && h.read(c, &input) {
			value, err := h.service.Rollback(c.Request.Context(), id, input.Version)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/installs/:id/remove", func(c *gin.Context) {
		var input agent_req.PluginVersionRequest
		if id, ok := h.id(c); ok && h.read(c, &input) {
			h.finish(c, gin.H{"ok": true}, h.service.Remove(c.Request.Context(), id, input.Version))
		}
	})
	plugins.POST("/installs/:id/reload", func(c *gin.Context) {
		var input agent_req.PluginVersionRequest
		if id, ok := h.id(c); ok && h.read(c, &input) {
			value, err := h.service.Reload(c.Request.Context(), id, input.Version)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/installs/:id/fork", func(c *gin.Context) {
		var input agent_req.PluginForkRequest
		if id, ok := h.id(c); ok && h.read(c, &input) {
			value, err := h.service.Fork(c.Request.Context(), id, input.Skill, input.Name)
			h.finish(c, value, err)
		}
	})
	plugins.GET("/skills", func(c *gin.Context) {
		value, err := h.service.LocalSkills(c.Request.Context())
		h.finish(c, value, err)
	})
	plugins.POST("/skills/import", func(c *gin.Context) {
		var input agent_req.PluginSkillNameRequest
		if h.read(c, &input) {
			value, err := h.service.ImportSkill(c.Request.Context(), input.Name)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/skills/delete", func(c *gin.Context) {
		var input agent_req.PluginSkillNameRequest
		if h.read(c, &input) {
			h.finish(c, gin.H{"ok": true}, h.service.DeleteSkillFiles(c.Request.Context(), input.Name))
		}
	})
	plugins.POST("/connections/:id/configure", func(c *gin.Context) {
		var input agent_req.PluginConnectionRequest
		if id, ok := h.id(c); ok && h.read(c, &input) {
			value, err := h.service.ConfigureConnection(c.Request.Context(), id, input)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/connections/:id/test", func(c *gin.Context) {
		if id, ok := h.id(c); ok {
			value, err := h.service.TestConnection(c.Request.Context(), userID(c), id)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/connections/:id/grant", func(c *gin.Context) {
		var input agent_req.PluginGrantRequest
		if id, ok := h.id(c); ok && h.read(c, &input) {
			value, err := h.service.GrantTools(c.Request.Context(), id, input)
			h.finish(c, value, err)
		}
	})
	plugins.POST("/connections/:id/disconnect", func(c *gin.Context) {
		var input agent_req.PluginVersionRequest
		if id, ok := h.id(c); ok && h.read(c, &input) {
			value, err := h.service.DisconnectConnection(c.Request.Context(), id, input.Version)
			h.finish(c, value, err)
		}
	})
}

// requireAdmin restricts plugin management: installing code and connecting services is an administrator decision.
func requireAdmin(c *gin.Context) {
	session, valid := c.MustGet("auth.session").(auth_resp.SessionResponse)
	if !valid || !session.User.IsAdmin {
		response.Fail(c, http.StatusForbidden, "仅管理员可管理插件")
		return
	}
	c.Next()
}

// userID reads the signed-in user, used to pick that user's outbound proxy.
func userID(c *gin.Context) int64 {
	return c.MustGet("auth.session").(auth_resp.SessionResponse).User.ID
}

// id parses the :id path parameter.
func (h *PluginRouter) id(c *gin.Context) (int64, bool) {
	var path agent_req.PluginIDRequest
	if c.ShouldBindUri(&path) != nil {
		h.fail(c, plugin_domain.ErrInvalid)
		return 0, false
	}
	return path.ID, true
}

// read decodes a strict JSON body and runs the DTO validation.
func (h *PluginRouter) read(c *gin.Context, input any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 128<<10)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(input) != nil || decoder.Decode(new(any)) != io.EOF || binding.Validator.ValidateStruct(input) != nil {
		h.fail(c, plugin_domain.ErrInvalid)
		return false
	}
	return true
}

// finish writes the value or maps the error.
func (h *PluginRouter) finish(c *gin.Context, value any, err error) {
	if err != nil {
		h.fail(c, err)
		return
	}
	response.Success(c, value)
}

// fail maps domain errors to statuses. Client errors carry their curated detail; upstream and internal errors
// return only the sentinel text, since transport errors can name internal hosts.
func (h *PluginRouter) fail(c *gin.Context, err error) {
	client := []struct {
		target error
		status int
	}{
		{plugin_domain.ErrInvalid, 400}, {plugin_domain.ErrPackageInvalid, 400}, {plugin_domain.ErrDigestMismatch, 400},
		{plugin_domain.ErrUnsupportedHost, 400}, {plugin_domain.ErrCredential, 400}, {plugin_domain.ErrSecretInManifest, 400},
		{plugin_domain.ErrNothingToInstall, 400}, {plugin_domain.ErrBlockedAddress, 400}, {plugin_domain.ErrNotFound, 404},
		{plugin_domain.ErrConflict, 409}, {plugin_domain.ErrSkillExists, 409}, {plugin_domain.ErrPreviewExpired, 410},
		{plugin_domain.ErrPackageTooLarge, 413}, {plugin_domain.ErrConnection, http.StatusBadGateway},
	}
	for _, rule := range client {
		if errors.Is(err, rule.target) {
			response.Fail(c, rule.status, err.Error())
			return
		}
	}
	for _, upstream := range []error{plugin_domain.ErrSourceUnreachable, plugin_domain.ErrHomeUnavailable} {
		if errors.Is(err, upstream) {
			logging.Error(c.Request.Context(), "plugin.upstream", err)
			response.Fail(c, http.StatusBadGateway, upstream.Error())
			return
		}
	}
	logging.Error(c.Request.Context(), "plugin.failed", err)
	response.Fail(c, http.StatusInternalServerError, "插件操作失败，请稍后重试")
}
