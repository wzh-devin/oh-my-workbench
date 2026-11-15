package settings

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"

	settings_req "github.com/devin/oh-my-workbench/api/internal/domain/req/settings"
	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	settings_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/settings"
	settings_domain "github.com/devin/oh-my-workbench/api/internal/domain/settings"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	settings_service "github.com/devin/oh-my-workbench/api/internal/service/settings"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

type SystemRouter struct {
	service *settings_service.SystemService
}

func NewSystemRouter(service *settings_service.SystemService) *SystemRouter {
	return &SystemRouter{service: service}
}

// 系统配置只允许真实管理员会话访问，普通设置接口不提供密钥入口。
func (h *SystemRouter) RegisterRoutes(group *gin.RouterGroup) {
	group.Use(func(c *gin.Context) {
		if !c.MustGet("auth.session").(auth_resp.SessionResponse).User.IsAdmin {
			response.Fail(c, http.StatusForbidden, "仅管理员可管理系统配置")
			c.Abort()
			return
		}
		c.Next()
	})
	group.GET("", h.get)
	group.PUT("", h.save)
}

func systemResult(c *gin.Context, view settings_resp.SystemSettingsResponse, err error) {
	if err == nil {
		response.Success(c, view)
		return
	}
	status, message := http.StatusServiceUnavailable, settings_domain.ErrSystemUnavailable.Error()
	if errors.Is(err, settings_domain.ErrSystemInvalid) {
		status, message = http.StatusBadRequest, err.Error()
	}
	if errors.Is(err, settings_domain.ErrConflict) {
		status, message = http.StatusConflict, err.Error()
	}
	if status >= 500 {
		logging.Error(c.Request.Context(), "settings.failed", err)
	}
	response.Fail(c, status, message)
}

func (h *SystemRouter) get(c *gin.Context) {
	view, err := h.service.View(c.Request.Context())
	systemResult(c, view, err)
}

func (h *SystemRouter) save(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8<<10)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	var input settings_req.SystemSaveRequest
	if decoder.Decode(&input) != nil || input.ConverterURL == nil || input.PushSubject == nil || input.Version == nil || decoder.Decode(new(any)) != io.EOF {
		systemResult(c, settings_resp.SystemSettingsResponse{}, settings_domain.ErrSystemInvalid)
		return
	}
	view, err := h.service.Save(c.Request.Context(), settings_req.SystemSettingsRequest{ConverterURL: *input.ConverterURL, PushSubject: *input.PushSubject, Version: *input.Version})
	systemResult(c, view, err)
}
