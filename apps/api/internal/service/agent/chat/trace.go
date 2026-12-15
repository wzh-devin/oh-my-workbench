package chat

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"strings"
	"sync"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

const (
	maxTracePayloadBytes = 512 << 10
	maxTraceNameRunes    = 160
	maxTraceSummaryRunes = 500
)

// traceHub 维护每个会话的实时 Trace SSE 订阅通道；仅推送轻量 Span 变更，不缓存大载荷。
type traceHub struct {
	mu   sync.RWMutex
	subs map[int64]map[chan agent_resp.TraceSpanResponse]struct{}
}

func newTraceHub() *traceHub {
	return &traceHub{
		subs: make(map[int64]map[chan agent_resp.TraceSpanResponse]struct{}),
	}
}

// Subscribe 注册一个会话级 Trace 实时订阅通道，返回通道与取消函数。
func (h *traceHub) Subscribe(sessionID int64) (<-chan agent_resp.TraceSpanResponse, func()) {
	ch := make(chan agent_resp.TraceSpanResponse, 64)
	h.mu.Lock()
	if h.subs[sessionID] == nil {
		h.subs[sessionID] = make(map[chan agent_resp.TraceSpanResponse]struct{})
	}
	h.subs[sessionID][ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		if group := h.subs[sessionID]; group != nil {
			delete(group, ch)
			if len(group) == 0 {
				delete(h.subs, sessionID)
			}
		}
		h.mu.Unlock()
	}
}

// Publish 非阻塞地向当前会话的 Trace 订阅者广播 Span 变更；慢消费端自动丢弃避免阻塞主链路。
func (h *traceHub) Publish(sessionID int64, span agent_resp.TraceSpanResponse) {
	h.mu.RLock()
	group := h.subs[sessionID]
	if len(group) == 0 {
		h.mu.RUnlock()
		return
	}
	for ch := range group {
		select {
		case ch <- span:
		default:
		}
	}
	h.mu.RUnlock()
}

// traceRecorder 管理单次 Run 的 Runtime Span ID → 数据库 BIGINT ID 映射、序号分配与 Run 根节点。
type traceRecorder struct {
	repos     *repository.Store
	hub       *traceHub
	sessionID int64
	runID     int64
	// rootName 是 Run 根节点的展示名，取自用户消息。
	rootName string

	mu      sync.Mutex
	seq     int
	rootID  int64
	spanIDs map[string]int64
	// placed 记录每个 Span 创建时的父节点与序号；后续帧缺省这两项时沿用，保证发布给实时订阅的行是完整的。
	placed map[string]spanPlacement
	starts  map[string]time.Time
	// denials 记录 Go 拒绝执行的工具调用（toolCallId → 结局），其 tool.call 结束时改写为受控结局而非工具错误。
	denials map[string]toolDenial
	// approvalWaits 累计每个工具调用等待用户审批的毫秒数，工具 Span 结束时据此拆分执行耗时。
	approvalWaits map[string]int64
}

// spanPlacement 是 Span 在树中的位置：父节点与 Run 内序号。
type spanPlacement struct {
	parent *int64
	seq    int
}

// toolDenial 是一次被审批拒绝或被规划模式禁止的工具调用。
type toolDenial struct {
	outcome string
	reason  string
}

// newTraceRecorder 创建单次 Run 的 Trace 记录器；rootName 用作 Run 根节点名称。
func newTraceRecorder(repos *repository.Store, hub *traceHub, sessionID, runID int64, rootName string) *traceRecorder {
	return &traceRecorder{
		repos:     repos,
		hub:       hub,
		sessionID: sessionID,
		runID:     runID,
		rootName:  cmp.Or(truncateRunes(strings.Join(strings.Fields(rootName), " "), maxTraceNameRunes), "Run"),
		spanIDs:   make(map[string]int64),
		placed:    make(map[string]spanPlacement),
		starts:    make(map[string]time.Time),
		denials:   make(map[string]toolDenial),

		approvalWaits: make(map[string]int64),
	}
}

// addApprovalWait 累计一次工具调用等待审批的时长。
func (r *traceRecorder) addApprovalWait(toolCallID string, waitMs int64) {
	r.mu.Lock()
	r.approvalWaits[toolCallID] += waitMs
	r.mu.Unlock()
}

// denyTool 登记一次被拒绝的工具调用，之后到达的同一调用的失败结束帧按受控结局记录。
func (r *traceRecorder) denyTool(toolCallID, outcome, reason string) {
	r.mu.Lock()
	r.denials[toolCallID] = toolDenial{outcome: outcome, reason: reason}
	r.mu.Unlock()
}

// Record 持久化一条来自 Runtime 或 Go 侧的 Trace Span；任何错误仅记录日志，绝不阻断主 Run。
func (r *traceRecorder) Record(ctx context.Context, event agent_dto.TraceSpanEvent) {
	if event.SpanID == "" || event.Kind == "" {
		return
	}
	now := time.Now().UTC()
	startedAt := now
	if event.StartedAtUnixMs > 0 {
		startedAt = time.UnixMilli(event.StartedAtUnixMs).UTC()
	}
	var endedAt *time.Time
	var durationMs int64
	if event.EndedAtUnixMs > 0 {
		t := time.UnixMilli(event.EndedAtUnixMs).UTC()
		endedAt = &t
		if d := t.Sub(startedAt).Milliseconds(); d > 0 {
			durationMs = d
		}
	} else if event.Phase == agent_domain.TracePhaseEnd {
		endedAt = &now
		if d := now.Sub(startedAt).Milliseconds(); d > 0 {
			durationMs = d
		}
	}

	var ttft *int64
	if event.TTFTMs > 0 {
		v := event.TTFTMs
		ttft = &v
	}

	attrs := normalizeJSONObject(event.AttrsJSON)
	hasPayload := len(event.PayloadJSON) > 0 || len(event.SystemPromptJSON) > 0 || len(event.ToolSchemasJSON) > 0

	r.mu.Lock()
	// The first frame of a run opens its root span; Go closes it with the run's terminal state in finishRun.
	var root *repository.AgentTraceSpan
	if r.rootID == 0 {
		r.rootID = idgen.Next()
		r.seq++
		root = &repository.AgentTraceSpan{
			ID:        r.rootID,
			SessionID: r.sessionID,
			RunID:     r.runID,
			Seq:       r.seq,
			Lane:      agent_domain.TraceLaneControl,
			Kind:      agent_domain.TraceKindRun,
			Name:      r.rootName,
			Status:    agent_domain.TraceStatusRunning,
			StartedAt: startedAt,
			Attrs:     json.RawMessage(`{"schemaVersion":1}`),
			CreatedAt: now,
		}
	}
	dbID, existed := r.spanIDs[event.SpanID]
	var seq int
	if !existed {
		dbID = idgen.Next()
		r.seq++
		seq = r.seq
		r.spanIDs[event.SpanID] = dbID
		r.starts[event.SpanID] = startedAt
	} else if prevStart, ok := r.starts[event.SpanID]; ok && !prevStart.IsZero() {
		startedAt = prevStart
		if endedAt != nil {
			if d := endedAt.Sub(startedAt).Milliseconds(); d > 0 {
				durationMs = d
			}
		}
	}
	// New spans without a known parent hang under the run root, so every run forms one tree.
	// Later frames without a parent keep the parent and seq set when the span was created: the published row
	// replaces the client's copy, and a row without its parent would jump out of the run in the live view.
	var parentDBID *int64
	if pid, ok := r.spanIDs[event.ParentSpanID]; ok && event.ParentSpanID != "" {
		parentDBID = &pid
	} else if !existed {
		parentDBID = &r.rootID
	} else {
		parentDBID = r.placed[event.SpanID].parent
	}
	if existed {
		seq = r.placed[event.SpanID].seq
	}
	r.placed[event.SpanID] = spanPlacement{parent: parentDBID, seq: seq}
	toolCallID := strings.TrimPrefix(event.SpanID, "tool:")
	denial, denied := r.denials[toolCallID]
	approvalWait := r.approvalWaits[toolCallID]
	r.mu.Unlock()

	lane := event.Lane
	if lane == "" {
		lane = agent_domain.TraceLaneControl
	}
	status := event.Status
	if status == "" {
		if event.Phase == agent_domain.TracePhaseEnd {
			status = agent_domain.TraceStatusOK
		} else {
			status = agent_domain.TraceStatusRunning
		}
	}
	// A denial is ordinary agent control flow: keep it out of tool error rates and mark it as a warning.
	if denied && event.Kind == agent_domain.TraceKindToolCall && status == agent_domain.TraceStatusError {
		status = agent_domain.TraceStatusOK
		attrs = mergeAttrs(attrs, map[string]any{
			"outcome":       denial.outcome,
			"level":         agent_domain.TraceLevelWarning,
			"statusMessage": denial.reason,
		})
	}
	// The tool span covers the whole call, including the time a person took to approve it.
	if event.Kind == agent_domain.TraceKindToolCall && event.Phase == agent_domain.TracePhaseEnd && approvalWait > 0 {
		attrs = mergeAttrs(attrs, map[string]any{
			"approvalWaitMs": approvalWait,
			"executionMs":    max(durationMs-approvalWait, 0),
		})
	}
	record := repository.AgentTraceSpan{
		ID:           dbID,
		SessionID:    r.sessionID,
		RunID:        r.runID,
		ParentSpanID: parentDBID,
		Seq:          seq,
		TurnIndex:    max(event.TurnIndex, 0),
		Lane:         lane,
		Kind:         event.Kind,
		Name:         truncateRunes(event.Name, maxTraceNameRunes),
		Status:       status,
		StartedAt:    startedAt,
		EndedAt:      endedAt,
		DurationMs:   durationMs,
		TTFTMs:       ttft,
		Summary:      truncateRunes(event.Summary, maxTraceSummaryRunes),
		HasPayload:   hasPayload,
		Attrs:        attrs,
		CreatedAt:    now,
	}

	writeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()

	if root != nil {
		if err := r.repos.AgentTrace.CreateSpan(writeCtx, *root); err != nil {
			slog.Warn("agent trace root span write failed", "runId", r.runID, "error", err)
		} else if r.hub != nil {
			r.hub.Publish(r.sessionID, toTraceSpanResponse(*root))
		}
	}

	var err error
	written := true
	if !existed {
		err = r.repos.AgentTrace.CreateSpan(writeCtx, record)
	} else {
		written, err = r.repos.AgentTrace.UpdateSpan(writeCtx, record)
	}
	if err != nil {
		slog.Warn("agent trace span write failed", "runId", r.runID, "kind", event.Kind, "error", err)
		return
	}
	// The span already reached a terminal state: a late or repeated frame must not change it or its payload.
	if !written {
		slog.Debug("agent trace frame after terminal state dropped", "runId", r.runID, "spanId", event.SpanID, "phase", event.Phase)
		return
	}

	if hasPayload {
		if payErr := r.writePayload(writeCtx, dbID, event, now); payErr != nil {
			slog.Warn("agent trace payload write failed", "runId", r.runID, "spanId", dbID, "error", payErr)
		}
	}

	if r.hub != nil {
		r.hub.Publish(r.sessionID, toTraceSpanResponse(record))
	}
}

// writePayload 将大载荷拆分为去重 Blob（systemPrompt/toolSchemas）与按需 Payload 落盘。
func (r *traceRecorder) writePayload(ctx context.Context, spanID int64, event agent_dto.TraceSpanEvent, now time.Time) error {
	var systemHash, toolsHash *string
	if len(event.SystemPromptJSON) > 0 && json.Valid(event.SystemPromptJSON) {
		sum := sha256Hex(event.SystemPromptJSON)
		if err := r.repos.AgentTrace.UpsertBlob(ctx, repository.AgentTraceBlob{
			SHA256:    sum,
			Kind:      agent_domain.TraceBlobSystemPrompt,
			ByteSize:  len(event.SystemPromptJSON),
			Content:   json.RawMessage(event.SystemPromptJSON),
			CreatedAt: now,
		}); err != nil {
			return err
		}
		systemHash = &sum
	}
	if len(event.ToolSchemasJSON) > 0 && json.Valid(event.ToolSchemasJSON) {
		sum := sha256Hex(event.ToolSchemasJSON)
		if err := r.repos.AgentTrace.UpsertBlob(ctx, repository.AgentTraceBlob{
			SHA256:    sum,
			Kind:      agent_domain.TraceBlobToolSchemas,
			ByteSize:  len(event.ToolSchemasJSON),
			Content:   json.RawMessage(event.ToolSchemasJSON),
			CreatedAt: now,
		}); err != nil {
			return err
		}
		toolsHash = &sum
	}

	raw := normalizeJSONObject(event.PayloadJSON)
	truncated := false
	if len(raw) > maxTracePayloadBytes {
		truncated = true
		preview := truncateRunes(string(raw), 16*1024)
		raw, _ = json.Marshal(map[string]any{
			"truncated": true,
			"origBytes": len(event.PayloadJSON),
			"preview":   preview,
		})
	}
	return r.repos.AgentTrace.UpsertPayload(ctx, repository.AgentTracePayload{
		SpanID:         spanID,
		RunID:          r.runID,
		SessionID:      r.sessionID,
		SystemBlobHash: systemHash,
		ToolsBlobHash:  toolsHash,
		Payload:        raw,
		ByteSize:       len(raw),
		Truncated:      truncated,
		CreatedAt:      now,
	})
}

// TraceOverview 返回全局 Trace 看板聚合 KPI 与高频工具排行。
func (s *Service) TraceOverview(ctx context.Context, days int) (agent_resp.TraceOverviewResponse, error) {
	var since *time.Time
	if days > 0 {
		t := time.Now().UTC().AddDate(0, 0, -days)
		since = &t
	}
	row, tools, err := s.repository.AgentTrace.OverviewStats(ctx, since)
	if err != nil {
		return agent_resp.TraceOverviewResponse{}, err
	}
	scores, err := s.repository.AgentTrace.ScoreStats(ctx, since)
	if err != nil {
		return agent_resp.TraceOverviewResponse{}, err
	}
	costAlert, err := traceCostAlert(ctx, s.repository)
	if err != nil {
		return agent_resp.TraceOverviewResponse{}, err
	}
	promptTotal := row.TotalInputTokens + row.TotalCacheRead + row.TotalCacheWrite
	var cacheHitRate float64
	if promptTotal > 0 {
		cacheHitRate = float64(row.TotalCacheRead) / float64(promptTotal)
	}
	topTools := make([]agent_resp.TraceToolStatItem, len(tools))
	for i, item := range tools {
		topTools[i] = agent_resp.TraceToolStatItem{
			ToolName:      item.ToolName,
			Category:      item.Category,
			CallCount:     item.CallCount,
			ErrorCount:    item.ErrorCount,
			AvgDurationMs: item.AvgDurationMs,
		}
	}
	return agent_resp.TraceOverviewResponse{
		TotalRuns:         row.TotalRuns,
		CompletedRuns:     row.CompletedRuns,
		FailedRuns:        row.FailedRuns,
		CancelledRuns:     row.CancelledRuns,
		RunningRuns:       row.RunningRuns,
		TotalInputTokens:  row.TotalInputTokens,
		TotalOutputTokens: row.TotalOutputTokens,
		TotalCacheRead:    row.TotalCacheRead,
		TotalCacheWrite:   row.TotalCacheWrite,
		CacheHitRate:      cacheHitRate,
		CompactionCount:   row.CompactionCount,
		ToolCallCount:     row.ToolCallCount,
		ToolErrorCount:    row.ToolErrorCount,
		TotalCost:         row.TotalCost,
		FeedbackPositive:  scores.FeedbackPositive,
		FeedbackNegative:  scores.FeedbackNegative,
		AvgQuality:        scores.AvgQuality,
		CostAlert:         costAlert,
		AvgDurationMs:     row.AvgDurationMs,
		P95DurationMs:     row.P95DurationMs,
		TopTools:          topTools,
	}, nil
}

// ListTraceRuns 按多维条件查询跨会话 Trace Run 列表。
func (s *Service) ListTraceRuns(ctx context.Context, filter repository.TraceRunFilter) (agent_resp.TraceRunListResponse, error) {
	rows, total, err := s.repository.AgentTrace.ListRuns(ctx, filter)
	if err != nil {
		return agent_resp.TraceRunListResponse{}, err
	}
	items := make([]agent_resp.TraceRunSummaryResponse, len(rows))
	for i, row := range rows {
		items[i] = toTraceRunSummary(row)
	}
	return agent_resp.TraceRunListResponse{Items: items, Total: total}, nil
}

// GetSessionTrace 返回单个会话的全部 Run 摘要与轻量 Span 时间线骨架。
func (s *Service) GetSessionTrace(ctx context.Context, sessionID int64) (agent_resp.TraceSessionResponse, error) {
	session, err := s.repository.AgentSession.Get(ctx, sessionID)
	if err != nil {
		return agent_resp.TraceSessionResponse{}, err
	}
	runRows, err := s.repository.AgentTrace.ListRunsBySession(ctx, sessionID)
	if err != nil {
		return agent_resp.TraceSessionResponse{}, err
	}
	spans, err := s.repository.AgentTrace.ListSpansBySession(ctx, sessionID)
	if err != nil {
		return agent_resp.TraceSessionResponse{}, err
	}
	scores, err := s.repository.AgentTrace.ListScoresBySession(ctx, sessionID)
	if err != nil {
		return agent_resp.TraceSessionResponse{}, err
	}
	runs := make([]agent_resp.TraceRunSummaryResponse, len(runRows))
	for i, row := range runRows {
		runs[i] = toTraceRunSummary(row)
	}
	spanResp := make([]agent_resp.TraceSpanResponse, len(spans))
	for i, span := range spans {
		spanResp[i] = toTraceSpanResponse(span)
	}
	return agent_resp.TraceSessionResponse{
		SessionID:    session.ID,
		SessionTitle: session.Title,
		Runs:         runs,
		Spans:        spanResp,
		Scores:       toTraceScoreResponses(scores),
	}, nil
}

// GetRunTrace 返回单次 Run 的摘要与完整 Span 列表。
func (s *Service) GetRunTrace(ctx context.Context, runID int64) (agent_resp.TraceRunDetailResponse, error) {
	run, err := s.repository.AgentRun.Get(ctx, runID)
	if err != nil {
		return agent_resp.TraceRunDetailResponse{}, err
	}
	spans, err := s.repository.AgentTrace.ListSpansByRun(ctx, runID)
	if err != nil {
		return agent_resp.TraceRunDetailResponse{}, err
	}
	scores, err := s.repository.AgentTrace.ListScoresByRun(ctx, runID)
	if err != nil {
		return agent_resp.TraceRunDetailResponse{}, err
	}
	var feedback, quality *float64
	for _, score := range scores {
		if score.SpanID != nil {
			continue
		}
		value := score.Value
		switch score.Name {
		case agent_domain.TraceScoreUserFeedback:
			feedback = &value
		case agent_domain.TraceScoreQuality:
			quality = &value
		}
	}
	var toolCalls, compactions, errorCount, warningCount int64
	var costTotal float64
	spanResp := make([]agent_resp.TraceSpanResponse, len(spans))
	for i, span := range spans {
		resp := toTraceSpanResponse(span)
		spanResp[i] = resp
		switch span.Kind {
		case agent_domain.TraceKindToolCall:
			toolCalls++
		case agent_domain.TraceKindCompaction:
			compactions++
		case agent_domain.TraceKindLLMCall:
			var attrs struct {
				Cost struct {
					Total float64 `json:"total"`
				} `json:"cost"`
			}
			_ = json.Unmarshal(span.Attrs, &attrs)
			costTotal += attrs.Cost.Total
		}
		// Same counting rule as the run list query: the root mirrors the run status and is not counted.
		if span.Kind != agent_domain.TraceKindRun {
			switch resp.Level {
			case agent_domain.TraceLevelError:
				errorCount++
			case agent_domain.TraceLevelWarning:
				warningCount++
			}
		}
	}
	summary := toTraceRunSummary(repository.TraceRunRow{
		ID:           run.ID,
		SessionID:    run.SessionID,
		Status:       run.Status,
		Request:      run.Request,
		Result:       run.Result,
		CreatedAt:    run.CreatedAt,
		UpdatedAt:    run.UpdatedAt,
		SpanCount:    int64(len(spans)),
		ToolCalls:    toolCalls,
		Compactions:  compactions,
		CostTotal:    costTotal,
		ErrorCount:   errorCount,
		WarningCount: warningCount,
		Feedback:     feedback,
		Quality:      quality,
	})
	return agent_resp.TraceRunDetailResponse{Run: summary, Spans: spanResp, Scores: toTraceScoreResponses(scores)}, nil
}

// GetSpanPayload 按需加载单个 Span 的完整载荷并解引用去重 Blob。
func (s *Service) GetSpanPayload(ctx context.Context, spanID int64) (agent_resp.TraceSpanPayloadResponse, error) {
	record, blobs, err := s.repository.AgentTrace.GetPayload(ctx, spanID)
	if err != nil {
		return agent_resp.TraceSpanPayloadResponse{}, err
	}
	resp := agent_resp.TraceSpanPayloadResponse{
		SpanID:    record.SpanID,
		RunID:     record.RunID,
		SessionID: record.SessionID,
		Payload:   normalizeJSONObject(record.Payload),
		ByteSize:  record.ByteSize,
		Truncated: record.Truncated,
	}
	if record.SystemBlobHash != nil {
		hash := strings.TrimSpace(*record.SystemBlobHash)
		resp.SystemBlobHash = hash
		if content, ok := blobs[hash]; ok {
			resp.SystemPrompt = content
		}
	}
	if record.ToolsBlobHash != nil {
		hash := strings.TrimSpace(*record.ToolsBlobHash)
		resp.ToolsBlobHash = hash
		if content, ok := blobs[hash]; ok {
			resp.ToolSchemas = content
		}
	}
	return resp, nil
}

// SubscribeTrace 订阅指定会话的实时 Trace Span 推送流。
func (s *Service) SubscribeTrace(sessionID int64) (<-chan agent_resp.TraceSpanResponse, func()) {
	return s.executor.traces.Subscribe(sessionID)
}

func toTraceRunSummary(row repository.TraceRunRow) agent_resp.TraceRunSummaryResponse {
	var req storedRunRequest
	_ = json.Unmarshal(row.Request, &req)
	var res storedRunResult
	_ = json.Unmarshal(row.Result, &res)
	durationMs := row.UpdatedAt.Sub(row.CreatedAt).Milliseconds()
	if durationMs < 0 {
		durationMs = 0
	}
	return agent_resp.TraceRunSummaryResponse{
		ID:            row.ID,
		SessionID:     row.SessionID,
		SessionTitle:  row.SessionTitle,
		Status:        row.Status,
		ModelID:       req.ModelID,
		ModelConfigID: req.ModelConfigID,
		PlanMode:      req.PlanMode,
		ErrorCode:     res.ErrorCode,
		DurationMs:    durationMs,
		SpanCount:     row.SpanCount,
		ModelCalls:    res.Usage.ModelCalls,
		ToolCalls:     row.ToolCalls,
		Compactions:   row.Compactions,
		CostTotal:     row.CostTotal,
		ErrorCount:    row.ErrorCount,
		WarningCount:  row.WarningCount,
		Feedback:      row.Feedback,
		Quality:       row.Quality,
		Usage:         res.Usage.response(),
		CreatedAt:     row.CreatedAt,
		UpdatedAt:     row.UpdatedAt,
	}
}

// toTraceSpanResponse 投影 Span 行；level 优先取上报值，未上报时由状态推导（失败与中断为 error）。
func toTraceSpanResponse(span repository.AgentTraceSpan) agent_resp.TraceSpanResponse {
	var attrs struct {
		Level         string `json:"level"`
		StatusMessage string `json:"statusMessage"`
	}
	_ = json.Unmarshal(span.Attrs, &attrs)
	level := attrs.Level
	if span.Status == agent_domain.TraceStatusError || span.Status == agent_domain.TraceStatusInterrupted {
		level = agent_domain.TraceLevelError
	} else if level == "" {
		level = agent_domain.TraceLevelDefault
	}
	return agent_resp.TraceSpanResponse{
		ID:            span.ID,
		SessionID:     span.SessionID,
		RunID:         span.RunID,
		ParentSpanID:  span.ParentSpanID,
		Seq:           span.Seq,
		TurnIndex:     span.TurnIndex,
		Lane:          span.Lane,
		Kind:          span.Kind,
		Name:          span.Name,
		Status:        span.Status,
		StartedAt:     span.StartedAt,
		EndedAt:       span.EndedAt,
		DurationMs:    span.DurationMs,
		TTFTMs:        span.TTFTMs,
		Summary:       span.Summary,
		HasPayload:    span.HasPayload,
		Attrs:         normalizeJSONObject(span.Attrs),
		Level:         level,
		StatusMessage: attrs.StatusMessage,
	}
}

// mergeAttrs 把 extra 合并进 Span 属性对象；无法解析的原属性按空对象处理。
func mergeAttrs(raw json.RawMessage, extra map[string]any) json.RawMessage {
	merged := map[string]any{}
	_ = json.Unmarshal(raw, &merged)
	for key, value := range extra {
		merged[key] = value
	}
	return mustJSON(merged)
}

func normalizeJSONObject(raw []byte) json.RawMessage {
	if len(raw) == 0 || !json.Valid(raw) {
		return json.RawMessage(`{}`)
	}
	return json.RawMessage(raw)
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func truncateRunes(s string, maxLen int) string {
	if maxLen <= 0 || len(s) <= maxLen {
		return s
	}
	runes := []rune(s)
	if len(runes) <= maxLen {
		return s
	}
	return string(runes[:maxLen])
}

func mustJSON(value any) []byte {
	raw, err := json.Marshal(value)
	if err != nil {
		return []byte(`{}`)
	}
	return raw
}
