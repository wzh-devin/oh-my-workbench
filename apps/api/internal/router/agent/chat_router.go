package agent

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	common_req "github.com/devin/oh-my-workbench/api/internal/domain/req/common"
	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
	agent_chat "github.com/devin/oh-my-workbench/api/internal/service/agent/chat"
	"github.com/devin/oh-my-workbench/api/internal/shared/cursor"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"
)

type ChatRouter struct {
	service *agent_chat.Service
}

func NewChatRouter(service *agent_chat.Service) *ChatRouter {
	return &ChatRouter{service: service}
}

// RegisterRoutes 挂载聊天、应用目录与审批接口。
func (h *ChatRouter) RegisterRoutes(group *gin.RouterGroup) {
	group.Use(logging.SensitiveBody)
	group.POST("/sessions/save", h.saveSession)
	group.GET("/sessions", h.listSessions)
	group.GET("/chat/models", h.listChatModels)
	group.GET("/chat/apps", func(c *gin.Context) {
		apps, err := h.service.MentionApps(c.Request.Context())
		finishChat(c, apps, err)
	})
	group.GET("/chat/usage", h.usageSummary)
	group.GET("/sessions/:id", h.getSession)
	group.POST("/sessions/:id/archive", h.archiveSession)
	group.POST("/sessions/:id/restore", h.restoreSession)
	group.DELETE("/sessions/:id", h.deleteSession)
	group.POST("/sessions/:id/messages", h.sendMessage)
	group.POST("/sessions/:id/runs/:runId/cancel", h.cancelRun)
	group.POST("/sessions/:id/runs/:runId/approvals/:approvalId", h.resolveApproval)
	group.GET("/sessions/:id/events", h.streamEvents)
	h.registerTraceRoutes(group)
}

func readChat(c *gin.Context, input any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(input) != nil || decoder.Decode(new(any)) != io.EOF || binding.Validator.ValidateStruct(input) != nil {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return false
	}
	return true
}

func (h *ChatRouter) saveSession(c *gin.Context) {
	var input agent_req.SaveSessionRequest
	if !readChat(c, &input) {
		return
	}

	value, err := h.service.SaveSession(c.Request.Context(), input)
	finishChat(c, value, err)
}

func (h *ChatRouter) listChatModels(c *gin.Context) {
	value, err := h.service.ListChatModels(c.Request.Context())
	finishChat(c, value, err)
}

func (h *ChatRouter) usageSummary(c *gin.Context) {
	value, err := h.service.UsageSummary(c.Request.Context())
	finishChat(c, value, err)
}

func (h *ChatRouter) getSession(c *gin.Context) {
	var path agent_req.SessionIDRequest
	if c.ShouldBindUri(&path) != nil {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}
	var page common_req.CursorPageRequest
	if c.ShouldBindQuery(&page) != nil {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}
	value, err := h.service.GetSession(c.Request.Context(), agent_req.SessionDetailRequest{ID: path.ID, CursorPageRequest: page})
	finishChat(c, value, err)
}

// sendMessage 复用已校验的会话，只将登录摘要交给后台操作。
func (h *ChatRouter) sendMessage(c *gin.Context) {
	var path agent_req.SessionIDRequest
	if c.ShouldBindUri(&path) != nil {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}
	var input agent_req.SendMessageRequest
	if !readChat(c, &input) {
		return
	}
	session := c.MustGet("auth.session").(auth_resp.SessionResponse)
	input.LoginUserID, input.LoginExpiry, input.LoginKey = session.User.ID, session.ExpiresAt, auth_router.CurrentSessionKey(c)
	value, err := h.service.SendMessage(c.Request.Context(), path.ID, input)
	finishChat(c, value, err)
}

func (h *ChatRouter) cancelRun(c *gin.Context) {
	var path agent_req.CancelRunRequest
	if c.ShouldBindUri(&path) != nil {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}
	value, err := h.service.CancelRun(c.Request.Context(), path.ID, path.RunID)
	finishChat(c, gin.H{"accepted": value}, err)
}

func (h *ChatRouter) listSessions(c *gin.Context) {
	var input agent_req.ListSessionsRequest
	if err := c.ShouldBindQuery(&input); err != nil {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}

	value, err := h.service.ListSessions(c.Request.Context(), input)
	finishChat(c, value, err)
}

func (h *ChatRouter) archiveSession(c *gin.Context) {
	var path agent_req.SessionIDRequest
	if c.ShouldBindUri(&path) != nil {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}
	value, err := h.service.ArchiveSession(c.Request.Context(), path.ID)
	finishChat(c, value, err)
}

func (h *ChatRouter) restoreSession(c *gin.Context) {
	var path agent_req.SessionIDRequest
	if c.ShouldBindUri(&path) != nil {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}
	value, err := h.service.RestoreSession(c.Request.Context(), path.ID)
	finishChat(c, value, err)
}

func (h *ChatRouter) deleteSession(c *gin.Context) {
	var path agent_req.SessionIDRequest
	if c.ShouldBindUri(&path) != nil {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}
	err := h.service.DeleteSession(c.Request.Context(), path.ID)
	finishChat(c, gin.H{"deleted": true}, err)
}

func (h *ChatRouter) resolveApproval(c *gin.Context) {
	sessionID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || sessionID <= 0 {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}
	runID, err := strconv.ParseInt(c.Param("runId"), 10, 64)
	if err != nil || runID <= 0 {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}
	approvalID := c.Param("approvalId")
	if approvalID == "" {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}
	var body agent_req.ResolveApprovalRequest
	if !readChat(c, &body) {
		return
	}
	if err := h.service.ResolveApproval(c.Request.Context(), sessionID, runID, approvalID, body.Approved, body.Reason); err != nil {
		if errors.Is(err, agent_chat.ErrApprovalNotFound) {
			response.Fail(c, http.StatusNotFound, "审批请求不存在或已处理")
			return
		}
		finishChat(c, nil, err)
		return
	}
	response.Success(c, gin.H{"ok": true})
}

// streamEvents 建立会话 SSE 长连接：优先使用 Last-Event-ID 或 after 参数补读历史事件，再持续监听唤醒推送。
func (h *ChatRouter) streamEvents(c *gin.Context) {
	sessionID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || sessionID <= 0 {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}

	// 自动重连时浏览器带 Last-Event-ID，优先级高于 URL 的 after 参数。
	cursorRaw := c.GetHeader("Last-Event-ID")
	if cursorRaw == "" {
		cursorRaw = c.DefaultQuery("after", "0")
	}
	cursor, err := strconv.ParseInt(cursorRaw, 10, 64)
	if err != nil || cursor < 0 {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
		return
	}

	notify, unsubscribe, err := h.service.SubscribeEvents(c.Request.Context(), sessionID)
	if err != nil {
		finishChat(c, nil, err)
		return
	}
	defer unsubscribe()

	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		response.Fail(c, http.StatusInternalServerError, "当前响应不支持流式输出")
		return
	}

	c.Header("Content-Type", "text/event-stream; charset=utf-8")
	c.Header("Cache-Control", "no-store")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)
	flusher.Flush()

	// flushNewEvents 从数据库拉取 cursor 之后的全部已提交事件并按 SSE 格式写出。
	flushNewEvents := func() bool {
		for {
			events, err := h.service.ListEventsAfter(c.Request.Context(), sessionID, cursor)
			if err != nil {
				return false
			}
			for _, event := range events {
				raw, err := json.Marshal(event)
				if err != nil {
					return false
				}
				if _, err := fmt.Fprintf(c.Writer, "id: %s\nevent: %s\ndata: %s\n\n", event.Seq, event.Type, raw); err != nil {
					return false
				}
				nextSeq, _ := strconv.ParseInt(event.Seq, 10, 64)
				if nextSeq > cursor {
					cursor = nextSeq
				}
			}
			if len(events) > 0 {
				flusher.Flush()
			}
			if len(events) < 100 {
				return true
			}
		}
	}

	// 首连立即补读一次，避免订阅前已经提交的事件被漏掉。
	if !flushNewEvents() {
		return
	}

	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-c.Request.Context().Done():
			return
		case <-notify:
			if !flushNewEvents() {
				return
			}
		case <-heartbeat.C:
			if _, err := fmt.Fprint(c.Writer, ": ping\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func finishChat(c *gin.Context, value any, err error) {
	switch {
	case err == nil:
		response.Success(c, value)
	case errors.Is(err, cursor.ErrInvalid), errors.Is(err, agent_domain.ErrSessionInvalid):
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrSessionInvalid.Error())
	case errors.Is(err, agent_domain.ErrSessionWorkspaceRequired):
		response.Fail(c, http.StatusConflict, err.Error())
	case errors.Is(err, agent_domain.ErrSessionNotFound):
		response.Fail(c, http.StatusNotFound, agent_domain.ErrSessionNotFound.Error())
	case errors.Is(err, agent_domain.ErrSessionNotArchived):
		response.Fail(c, http.StatusConflict, agent_domain.ErrSessionNotArchived.Error())
	case errors.Is(err, agent_domain.ErrSessionBusy):
		response.Fail(c, http.StatusConflict, agent_domain.ErrSessionBusy.Error())
	case errors.Is(err, agent_domain.ErrSessionConflict):
		response.Fail(c, http.StatusConflict, agent_domain.ErrSessionConflict.Error())
	case errors.Is(err, agent_domain.ErrPlanUnavailable):
		response.Fail(c, http.StatusConflict, agent_domain.ErrPlanUnavailable.Error())
	case errors.Is(err, agent_domain.ErrPlanDecisionRequired):
		response.Fail(c, http.StatusConflict, agent_domain.ErrPlanDecisionRequired.Error())
	case errors.Is(err, agent_domain.ErrChatModelUnavailable):
		response.Fail(c, http.StatusUnprocessableEntity, agent_domain.ErrChatModelUnavailable.Error())
	case errors.Is(err, agent_domain.ErrCodexReauth):
		response.Fail(c, http.StatusUnprocessableEntity, agent_domain.ErrCodexReauth.Error())
	default:
		logging.Error(c.Request.Context(), "agent.chat.unavailable", agent_domain.ErrSessionUnavailable)
		response.Fail(c, http.StatusServiceUnavailable, agent_domain.ErrSessionUnavailable.Error())
	}
}
