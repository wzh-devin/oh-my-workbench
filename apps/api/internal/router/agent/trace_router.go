package agent

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
	"github.com/gin-gonic/gin"
)

// registerTraceRoutes 在 /api/agent 下挂载 Trace 可观测查询与实时订阅路由。
func (h *ChatRouter) registerTraceRoutes(group *gin.RouterGroup) {
	group.GET("/traces/overview", h.traceOverview)
	group.GET("/traces/runs", h.listTraceRuns)
	group.GET("/traces/sessions", h.listTraceSessions)
	group.GET("/traces/sessions/:id", h.getSessionTrace)
	group.GET("/traces/sessions/:id/events", h.streamSessionTrace)
	group.GET("/traces/runs/:runId", h.getRunTrace)
	group.GET("/traces/spans/:spanId/payload", h.getSpanPayload)
	group.POST("/traces/scores/save", h.saveTraceScore)
	group.POST("/traces/scores/delete", h.deleteTraceScore)
	group.GET("/traces/settings", h.getTraceSettings)
	group.POST("/traces/settings/save", h.saveTraceSettings)
}

// pageQuery 解析 limit / offset 查询参数；limit 取 1–100，缺省为 fallback。
func pageQuery(c *gin.Context, fallback int) (limit, offset int, ok bool) {
	limit = fallback
	if raw := c.Query("limit"); raw != "" {
		v, err := strconv.Atoi(raw)
		if err != nil || v <= 0 || v > 100 {
			response.Fail(c, http.StatusBadRequest, agent_domain.ErrInvalid.Error())
			return 0, 0, false
		}
		limit = v
	}
	if raw := c.Query("offset"); raw != "" {
		v, err := strconv.Atoi(raw)
		if err != nil || v < 0 {
			response.Fail(c, http.StatusBadRequest, agent_domain.ErrInvalid.Error())
			return 0, 0, false
		}
		offset = v
	}
	return limit, offset, true
}

func (h *ChatRouter) traceOverview(c *gin.Context) {
	days := 0
	if raw := c.Query("days"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 0 || parsed > 365 {
			response.Fail(c, http.StatusBadRequest, agent_domain.ErrInvalid.Error())
			return
		}
		days = parsed
	}
	value, err := h.service.TraceOverview(c.Request.Context(), days)
	finishChat(c, value, err)
}

func (h *ChatRouter) listTraceRuns(c *gin.Context) {
	filter := repository.TraceRunFilter{
		Status:        c.Query("status"),
		ModelID:       c.Query("modelId"),
		ToolName:      c.Query("toolName"),
		Query:         c.Query("q"),
		HasCompaction: c.Query("hasCompaction") == "true",
		HasError:      c.Query("hasError") == "true",
		HasWarning:    c.Query("hasWarning") == "true",
		Feedback:      c.Query("feedback"),
	}
	if filter.Feedback != "" && filter.Feedback != "positive" && filter.Feedback != "negative" {
		response.Fail(c, http.StatusBadRequest, agent_domain.ErrInvalid.Error())
		return
	}
	if raw := c.Query("sessionId"); raw != "" {
		id, ok := parseID(c, raw)
		if !ok {
			return
		}
		filter.SessionID = id
	}
	limit, offset, ok := pageQuery(c, 30)
	if !ok {
		return
	}
	filter.Limit, filter.Offset = limit, offset
	value, err := h.service.ListTraceRuns(c.Request.Context(), filter)
	finishChat(c, value, err)
}

// listTraceSessions 分页列出有执行记录的会话及其汇总，q 按标题或会话 ID 过滤。
func (h *ChatRouter) listTraceSessions(c *gin.Context) {
	limit, offset, ok := pageQuery(c, 30)
	if !ok {
		return
	}
	value, err := h.service.ListTraceSessions(c.Request.Context(), c.Query("q"), limit, offset)
	finishChat(c, value, err)
}

// saveTraceScore 新增或修改一次 Run 或单个步骤的用户评分。
func (h *ChatRouter) saveTraceScore(c *gin.Context) {
	var input agent_req.SaveTraceScoreRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.SaveTraceScore(c.Request.Context(), input)
	finish(c, value, err)
}

// deleteTraceScore 删除一条评分。
func (h *ChatRouter) deleteTraceScore(c *gin.Context) {
	var input agent_req.DeleteTraceScoreRequest
	if !read(c, &input) {
		return
	}
	finish(c, gin.H{"ok": true}, h.service.DeleteTraceScore(c.Request.Context(), input.ID))
}

// getTraceSettings 返回成本告警阈值。
func (h *ChatRouter) getTraceSettings(c *gin.Context) {
	value, err := h.service.GetTraceSettings(c.Request.Context())
	finish(c, value, err)
}

// saveTraceSettings 保存成本告警阈值。
func (h *ChatRouter) saveTraceSettings(c *gin.Context) {
	var input agent_req.SaveTraceSettingsRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.SaveTraceSettings(c.Request.Context(), input)
	finish(c, value, err)
}

func (h *ChatRouter) getSessionTrace(c *gin.Context) {
	id, ok := parseID(c, c.Param("id"))
	if !ok {
		return
	}
	value, err := h.service.GetSessionTrace(c.Request.Context(), id)
	finishChat(c, value, err)
}

func (h *ChatRouter) getRunTrace(c *gin.Context) {
	id, ok := parseID(c, c.Param("runId"))
	if !ok {
		return
	}
	value, err := h.service.GetRunTrace(c.Request.Context(), id)
	finishChat(c, value, err)
}

func (h *ChatRouter) getSpanPayload(c *gin.Context) {
	id, ok := parseID(c, c.Param("spanId"))
	if !ok {
		return
	}
	value, err := h.service.GetSpanPayload(c.Request.Context(), id)
	finishChat(c, value, err)
}

// streamSessionTrace 推送当前会话实时的轻量 Trace Span 变更，驱动前端动态时间线。
func (h *ChatRouter) streamSessionTrace(c *gin.Context) {
	id, ok := parseID(c, c.Param("id"))
	if !ok {
		return
	}
	ch, unsubscribe := h.service.SubscribeTrace(id)
	defer unsubscribe()

	c.Writer.Header().Set("Content-Type", "text/event-stream")
	c.Writer.Header().Set("Cache-Control", "no-cache")
	c.Writer.Header().Set("Connection", "keep-alive")
	c.Writer.Header().Set("X-Accel-Buffering", "no")
	c.Writer.WriteHeader(http.StatusOK)
	c.Writer.Flush()

	heartbeat := time.NewTicker(20 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-c.Request.Context().Done():
			return
		case <-heartbeat.C:
			_, _ = fmt.Fprint(c.Writer, ": ping\n\n")
			c.Writer.Flush()
		case span := <-ch:
			raw, err := json.Marshal(span)
			if err != nil {
				continue
			}
			_, _ = fmt.Fprintf(c.Writer, "event: trace.span\ndata: %s\n\n", raw)
			c.Writer.Flush()
		}
	}
}
