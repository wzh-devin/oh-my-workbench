package handler

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	authdomain "github.com/devin/oh-my-workbench/api/internal/modules/auth/domain"
	authhandler "github.com/devin/oh-my-workbench/api/internal/modules/auth/handler"
	settings "github.com/devin/oh-my-workbench/api/internal/modules/settings/domain"
	model_service "github.com/devin/oh-my-workbench/api/internal/modules/settings/service"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
	"github.com/gin-gonic/gin"
)

// ModelsHandler 接收当前用户的模型配置与连接测试请求。
type ModelsHandler struct {
	service *model_service.ModelService
}

func NewModelsHandler(service *model_service.ModelService) *ModelsHandler {
	return &ModelsHandler{
		service: service,
	}
}

func (h *ModelsHandler) RegisterRoutes(group *gin.RouterGroup) {
	group.GET("", h.get)
	group.PUT("", h.save)
	group.POST("/test", h.test)
}

func (h *ModelsHandler) get(c *gin.Context) {
	uid := authhandler.CurrentUserID(c)

	view, err := h.service.Models(c.Request.Context(), uid)
	if err != nil {
		logging.Error(c.Request.Context(), "settings.models.read_failed", err)
		response.Fail(
			c,
			http.StatusServiceUnavailable,
			"模型配置读取失败，请稍后重试",
		)
		return
	}
	response.Success(c, view)
}

func (h *ModelsHandler) save(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20)

	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()

	var body struct {
		Providers    *[]settings.ModelProviderInput `json:"providers"`
		DefaultModel *settings.ModelSelection       `json:"defaultModel"`
		Version      *int                           `json:"version"`
	}

	if decoder.Decode(&body) != nil ||
		decoder.Decode(new(any)) != io.EOF ||
		body.Providers == nil ||
		body.Version == nil {
		response.Fail(c, http.StatusBadRequest, "请求格式无效，请提交服务商列表和版本")
		return
	}

	view, err := h.service.SaveModel(
		c.Request.Context(),
		authhandler.CurrentUserID(c),
		settings.ModelsInput{
			Providers:    *body.Providers,
			DefaultModel: body.DefaultModel,
			Version:      *body.Version,
		},
	)
	if err == nil {
		response.Success(c, view)
		return
	}

	status := http.StatusServiceUnavailable
	message := "模型配置保存失败，请稍后重试"

	switch {
	case errors.Is(err, settings.ErrModelInvalid):
		status, message = http.StatusBadRequest, err.Error()
	case errors.Is(err, settings.ErrConflict):
		status, message = http.StatusConflict, err.Error()
	case errors.Is(err, authdomain.ErrUnauthorized):
		status, message = http.StatusUnauthorized, "用户不存在或已停用"
	default:
		logging.Error(c.Request.Context(), "settings.models.save_failed", err)
	}
	response.Fail(c, status, message)
}

func (h *ModelsHandler) test(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8<<10)

	var input settings.ModelConnectionInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.Fail(c, http.StatusBadRequest, "请求格式错误")
		return
	}

	result, err := h.service.TestModel(
		c.Request.Context(),
		authhandler.CurrentUserID(c),
		input,
	)
	switch {
	case err == nil:
		response.Success(c, result)
	case errors.Is(err, authdomain.ErrUnauthorized):
		response.Fail(c, http.StatusUnauthorized, "请重新登录")
	case errors.Is(err, settings.ErrModelInvalid):
		response.Fail(c, http.StatusBadRequest, err.Error())
	default:
		logging.Error(c.Request.Context(), "settings.models.test_failed", err)
		response.Fail(c, http.StatusBadGateway, "连接失败，请检查 API Key 或接口地址")
	}
}
