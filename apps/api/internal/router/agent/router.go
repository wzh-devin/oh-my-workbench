package agent

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	agent_service "github.com/devin/oh-my-workbench/api/internal/service/agent"
	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"
)

type Router struct{ service *agent_service.Service }

func NewRouter(service *agent_service.Service) *Router { return &Router{service: service} }

func (h *Router) RegisterRoutes(group *gin.RouterGroup) {
	group.Use(logging.SensitiveBody, func(c *gin.Context) {
		value, exists := c.Get("auth.session")
		session, valid := value.(auth_resp.SessionResponse)
		if !exists || !valid {
			response.Fail(c, http.StatusUnauthorized, "请先登录")
			return
		}
		if !session.User.IsAdmin {
			response.Fail(c, http.StatusForbidden, "仅管理员可管理模型配置")
			return
		}
		c.Next()
	})
	group.GET("/preferences", h.getPreferences)
	group.POST("/preferences/save", h.savePreferences)
	group.GET("/providers", h.listProviders)
	group.GET("/providers/:id", h.getProvider)
	group.POST("/providers/save", h.saveProvider)
	group.POST("/providers/workspace", h.saveWorkspace)
	group.POST("/providers/catalog", h.listWorkspaceCatalog)
	group.POST("/providers/test-model", h.testWorkspaceModel)
	group.POST("/providers/update", h.updateProvider)
	group.POST("/providers/deleteBatch", h.deleteProviders)
	group.POST("/providers/test", h.testProvider)
	group.POST("/providers/codex/start", h.startCodexLogin)
	group.POST("/providers/codex/poll", h.pollCodexLogin)
	group.GET("/providers/:id/models", h.listCatalog)
	group.GET("/models", h.listModels)
	group.GET("/models/:id", h.getModel)
	group.POST("/models/save", h.saveModel)
	group.POST("/models/update", h.updateModel)
	group.POST("/models/deleteBatch", h.deleteModels)
	group.POST("/models/test", h.testModel)
}

func fail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, agent_domain.ErrProviderNameExists):
		response.Fail(c, 409, agent_domain.ErrProviderNameExists.Error())
	case errors.Is(err, agent_domain.ErrCodexDeviceExpired):
		response.Fail(c, http.StatusGone, agent_domain.ErrCodexDeviceExpired.Error())
	case errors.Is(err, agent_domain.ErrCodexReauth), errors.Is(err, agent_domain.ErrCodexDeviceDisabled):
		response.Fail(c, http.StatusUnprocessableEntity, err.Error())
	case errors.Is(err, agent_domain.ErrCodexUnavailable):
		response.Fail(c, http.StatusServiceUnavailable, agent_domain.ErrCodexUnavailable.Error())
	case errors.Is(err, agent_domain.ErrModelValidation):
		response.Fail(c, 422, err.Error())
	case errors.Is(err, agent_domain.ErrInvalid), errors.Is(err, jsonconfig.ErrInvalid):
		response.Fail(c, 400, agent_domain.ErrInvalid.Error())
	case errors.Is(err, agent_domain.ErrNotFound):
		response.Fail(c, 404, agent_domain.ErrNotFound.Error())
	case errors.Is(err, agent_domain.ErrConflict):
		response.Fail(c, 409, agent_domain.ErrConflict.Error())
	case errors.Is(err, agent_domain.ErrNotImplemented):
		response.Fail(c, 501, agent_domain.ErrNotImplemented.Error())
	default:
		// 不记录任意上游错误原文，避免供应商错误携带凭据。
		logging.Error(c.Request.Context(), "agent.unavailable", agent_domain.ErrUnavailable)
		response.Fail(c, 503, agent_domain.ErrUnavailable.Error())
	}
}

func read(c *gin.Context, input any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(input) != nil || decoder.Decode(new(any)) != io.EOF || binding.Validator.ValidateStruct(input) != nil {
		fail(c, agent_domain.ErrInvalid)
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

func parseID(c *gin.Context, value string) (int64, bool) {
	id, err := strconv.ParseInt(value, 10, 64)
	if err != nil || id <= 0 || strconv.FormatInt(id, 10) != value {
		fail(c, agent_domain.ErrInvalid)
		return 0, false
	}
	return id, true
}
