package handler

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	agent_service "github.com/devin/oh-my-workbench/api/internal/modules/agent/service"
	auth_domain "github.com/devin/oh-my-workbench/api/internal/modules/auth/domain"
	auth_handler "github.com/devin/oh-my-workbench/api/internal/modules/auth/handler"
	settings_domain "github.com/devin/oh-my-workbench/api/internal/modules/settings/domain"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
	"github.com/gin-gonic/gin"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type Handler struct {
	service *agent_service.Service
}

func NewHandler(service *agent_service.Service) *Handler {
	return &Handler{
		service: service,
	}
}

func (h *Handler) RegisterRoutes(group *gin.RouterGroup) {
	group.POST("/session", h.createSession)
	group.POST("/session/:sessionId/message", h.sendMessage)
}

func (h *Handler) createSession(c *gin.Context) {
	var input *struct {
		Model *settings_domain.ModelSelection `json:"model"`
		ToolNames []string `json:"toolNames"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || input == nil || decoder.Decode(new(any)) != io.EOF {
		response.Fail(c, http.StatusBadRequest, "请求格式无效")
		return;
	}

	id, err := h.service.CreateSession(
		c.Request.Context(),
		auth_handler.CurrentUserID(c),
		input.Model,
		input.ToolNames,
	)
	finish(c, gin.H{
		"sessionId": id,
	}, err)
}

func (h *Handler) sendMessage(c *gin.Context) {
	var input *struct {
		Text string `json:"text"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || input == nil || decoder.Decode(new(any)) != io.EOF || strings.TrimSpace(input.Text) == "" {
		response.Fail(c, http.StatusBadRequest, "请提交有效的消息文本")
		return
	}

	text, err := h.service.SendMessage(
		c.Request.Context(), auth_handler.CurrentUserID(c), c.Param("sessionId"), input.Text,
	)
	finish(c, gin.H{"text": text}, err)
}

func finish(c *gin.Context, data any, err error) {
	if c.Request.Context().Err() != nil {
		return
	}
	if err == nil {
		response.Success(c, data)
		return
	}
	httpStatus, message := http.StatusInternalServerError, "会话操作失败，请稍后重试"
	switch {
	case errors.Is(err, auth_domain.ErrUnauthorized):
		httpStatus, message = http.StatusUnauthorized, "请重新登录"
	case errors.Is(err, settings_domain.ErrModelInvalid):
		httpStatus, message = http.StatusBadRequest, err.Error()
	default:
		rpcStatus, isRPC := status.FromError(err)
		if isRPC {
			httpStatus, message = http.StatusBadGateway, "Agent 请求失败，请稍后重试"
		}
		switch rpcStatus.Code() {
		case codes.InvalidArgument:
			httpStatus, message = http.StatusBadRequest, "会话参数无效"
		case codes.NotFound:
			httpStatus, message = http.StatusNotFound, "会话不存在或已失效"
		case codes.FailedPrecondition:
			httpStatus, message = http.StatusConflict, "会话正在处理上一条消息"
		case codes.Unavailable:
			httpStatus, message = http.StatusServiceUnavailable, "Agent 暂时不可用，请检查模型配置或稍后重试"
		case codes.DeadlineExceeded:
			httpStatus, message = http.StatusGatewayTimeout, "Agent 请求超时，请重试"
		case codes.Unimplemented:
			httpStatus, message = http.StatusNotImplemented, "该功能尚未接入"
		default:
			logging.Error(c.Request.Context(), "agent.request_failed", err)
		}
	}
	response.Fail(c, httpStatus, message)
}
