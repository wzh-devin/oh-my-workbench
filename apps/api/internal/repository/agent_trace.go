package repository

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"gorm.io/gorm/clause"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
)

// AgentTraceSpan 存储单次 Run 内的单个可观测执行节点。
type AgentTraceSpan struct {
	ID           int64           `gorm:"primaryKey;autoIncrement:false"`
	SessionID    int64
	RunID        int64
	ParentSpanID *int64
	Seq          int
	TurnIndex    int
	Lane         string
	Kind         string
	Name         string
	Status       string
	StartedAt    time.Time
	EndedAt      *time.Time
	DurationMs   int64
	TTFTMs       *int64
	Summary      string
	HasPayload   bool
	Attrs        json.RawMessage `gorm:"type:jsonb"`
	CreatedAt    time.Time
}

func (AgentTraceSpan) TableName() string { return "omw_agent_trace_span" }

// AgentTraceBlob 按 SHA-256 去重存储 systemPrompt / toolSchemas 等高复用大对象。
type AgentTraceBlob struct {
	SHA256    string          `gorm:"column:sha256;primaryKey"`
	Kind      string
	ByteSize  int
	Content   json.RawMessage `gorm:"type:jsonb"`
	CreatedAt time.Time
}

func (AgentTraceBlob) TableName() string { return "omw_agent_trace_blob" }

// AgentTracePayload 存储单个追踪节点的按需完整载荷。
type AgentTracePayload struct {
	SpanID         int64           `gorm:"primaryKey;autoIncrement:false"`
	RunID          int64
	SessionID      int64
	SystemBlobHash *string
	ToolsBlobHash  *string
	Payload        json.RawMessage `gorm:"type:jsonb"`
	ByteSize       int
	Truncated      bool
	CreatedAt      time.Time
}

func (AgentTracePayload) TableName() string { return "omw_agent_trace_payload" }

// TraceRunFilter 跨会话 Trace Run 查询筛选条件。
type TraceRunFilter struct {
	SessionID     int64
	Status        string
	ModelID       string
	ToolName      string
	Query         string
	HasCompaction bool
	HasError      bool
	// HasWarning 只保留存在告警级别步骤的 Run；Feedback 为 positive/negative 时按用户反馈筛选。
	HasWarning bool
	Feedback   string
	Limit      int
	Offset        int
}

// TraceRunRow 聚合后的 Run 列表查询行。
type TraceRunRow struct {
	ID           int64
	SessionID    int64
	SessionTitle string
	Status       string
	Request      json.RawMessage
	Result       json.RawMessage
	CreatedAt    time.Time
	UpdatedAt    time.Time
	SpanCount    int64
	ToolCalls    int64
	Compactions  int64
	// CostTotal 是全部模型调用的成本合计（Pi 模型目录单价，USD），未配置单价时为 0。
	CostTotal    float64
	ErrorCount   int64
	WarningCount int64
	// Feedback 与 Quality 是 Run 整体的用户评分，未评分时为空。
	Feedback *float64
	Quality  *float64
}

// TraceToolStatRow 工具统计聚合行。
type TraceToolStatRow struct {
	ToolName      string
	Category      string
	CallCount     int64
	ErrorCount    int64
	AvgDurationMs int64
}

// TraceOverviewRow 全局 Trace 聚合指标。
type TraceOverviewRow struct {
	TotalRuns         int64
	CompletedRuns     int64
	FailedRuns        int64
	CancelledRuns     int64
	RunningRuns       int64
	TotalInputTokens  int64
	TotalOutputTokens int64
	TotalCacheRead    int64
	TotalCacheWrite   int64
	CompactionCount   int64
	ToolCallCount     int64
	ToolErrorCount    int64
	TotalCost         float64
	AvgDurationMs     int64
	P95DurationMs     int64
}

type AgentTraceRepository struct{ *Store }

// CreateSpan 插入一条新的 Trace Span 记录。
func (r *AgentTraceRepository) CreateSpan(ctx context.Context, record AgentTraceSpan) error {
	return agentStorageError(r.db.WithContext(ctx).Create(&record).Error)
}

// UpdateSpan 更新进行中 Span 的状态、耗时、TTFT、摘要与属性；返回是否命中。
// 只匹配 running 行：终态不可再改，乱序到达的 start/update 或重复的 end 会被丢弃。
func (r *AgentTraceRepository) UpdateSpan(ctx context.Context, record AgentTraceSpan) (bool, error) {
	updates := map[string]any{
		"status":      record.Status,
		"ended_at":    record.EndedAt,
		"duration_ms": record.DurationMs,
		"ttft_ms":     record.TTFTMs,
		"summary":     record.Summary,
		"has_payload": record.HasPayload,
		"attrs":       record.Attrs,
	}
	if record.ParentSpanID != nil {
		updates["parent_span_id"] = record.ParentSpanID
	}
	if record.Name != "" {
		updates["name"] = record.Name
	}
	result := r.db.WithContext(ctx).Model(&AgentTraceSpan{}).
		Where("id = ? AND status = ?", record.ID, agent_domain.TraceStatusRunning).
		Updates(updates)
	if result.Error != nil {
		return false, agentStorageError(result.Error)
	}
	return result.RowsAffected > 0, nil
}

// FinishRunningSpans 把 Run 下仍为 running 的 Span 收敛为 status，并返回被收敛的行。
// 结束时间不早于 Span 自身开始时间；attrs.finalizedBy 标记该终态来自 Run 收敛而非 Runtime 上报。
func (r *AgentTraceRepository) FinishRunningSpans(ctx context.Context, runID int64, status string, endedAt time.Time) ([]AgentTraceSpan, error) {
	var spans []AgentTraceSpan
	err := r.db.WithContext(ctx).Raw(`
		UPDATE omw_agent_trace_span
		SET status = ?,
		    ended_at = GREATEST(started_at, ?),
		    duration_ms = GREATEST(0, (EXTRACT(EPOCH FROM (? - started_at)) * 1000)::bigint),
		    attrs = attrs || '{"finalizedBy":"run"}'::jsonb
		WHERE run_id = ? AND status = ?
		RETURNING *`,
		status, endedAt, endedAt, runID, agent_domain.TraceStatusRunning,
	).Scan(&spans).Error
	return spans, agentStorageError(err)
}

// FinishRootSpan 用 Run 终态收敛其根节点并合并 attrs；根节点不存在（Run 未产生任何 Span）时返回空。
func (r *AgentTraceRepository) FinishRootSpan(ctx context.Context, runID int64, status, summary string, attrs json.RawMessage, endedAt time.Time) ([]AgentTraceSpan, error) {
	var spans []AgentTraceSpan
	err := r.db.WithContext(ctx).Raw(`
		UPDATE omw_agent_trace_span
		SET status = ?,
		    summary = ?,
		    ended_at = GREATEST(started_at, ?),
		    duration_ms = GREATEST(0, (EXTRACT(EPOCH FROM (? - started_at)) * 1000)::bigint),
		    attrs = attrs || ?::jsonb
		WHERE run_id = ? AND kind = ? AND status = ?
		RETURNING *`,
		status, summary, endedAt, endedAt, string(attrs), runID, agent_domain.TraceKindRun, agent_domain.TraceStatusRunning,
	).Scan(&spans).Error
	return spans, agentStorageError(err)
}

// FinishOrphanSpans 把所属 Run 已终结却仍为 running 的 Span 收敛为 interrupted，返回收敛行数。
// 用于启动恢复：覆盖进程崩溃前未来得及收敛的 Span 与引入收敛前遗留的历史数据。
func (r *AgentTraceRepository) FinishOrphanSpans(ctx context.Context) (int64, error) {
	result := r.db.WithContext(ctx).Exec(`
		UPDATE omw_agent_trace_span s
		SET status = ?,
		    ended_at = GREATEST(s.started_at, r.updated_at),
		    duration_ms = GREATEST(0, (EXTRACT(EPOCH FROM (r.updated_at - s.started_at)) * 1000)::bigint),
		    attrs = s.attrs || '{"finalizedBy":"recovery"}'::jsonb
		FROM omw_agent_run r
		WHERE s.run_id = r.id AND s.status = ? AND r.status NOT IN (?, ?)`,
		agent_domain.TraceStatusInterrupted, agent_domain.TraceStatusRunning,
		agent_domain.RunStatusPending, agent_domain.RunStatusRunning,
	)
	return result.RowsAffected, agentStorageError(result.Error)
}

// UpsertBlob 按 SHA-256 去重写入 Blob，已存在则跳过。
func (r *AgentTraceRepository) UpsertBlob(ctx context.Context, blob AgentTraceBlob) error {
	return agentStorageError(
		r.db.WithContext(ctx).
			Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "sha256"}}, DoNothing: true}).
			Create(&blob).Error,
	)
}

// UpsertPayload 写入或更新单个 Span 的完整载荷。
func (r *AgentTraceRepository) UpsertPayload(ctx context.Context, payload AgentTracePayload) error {
	return agentStorageError(
		r.db.WithContext(ctx).
			Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "span_id"}},
				DoUpdates: clause.AssignmentColumns([]string{"system_blob_hash", "tools_blob_hash", "payload", "byte_size", "truncated"}),
			}).
			Create(&payload).Error,
	)
}

// ListSpansBySession 按时间与序号返回单个会话的全部 Trace Span。
func (r *AgentTraceRepository) ListSpansBySession(ctx context.Context, sessionID int64) ([]AgentTraceSpan, error) {
	var spans []AgentTraceSpan
	err := r.db.WithContext(ctx).
		Where("session_id = ?", sessionID).
		Order("started_at ASC, run_id ASC, seq ASC").
		Find(&spans).Error
	return spans, agentStorageError(err)
}

// ListSpansByRun 按序号返回单次 Run 的全部 Trace Span。
func (r *AgentTraceRepository) ListSpansByRun(ctx context.Context, runID int64) ([]AgentTraceSpan, error) {
	var spans []AgentTraceSpan
	err := r.db.WithContext(ctx).
		Where("run_id = ?", runID).
		Order("seq ASC").
		Find(&spans).Error
	return spans, agentStorageError(err)
}

// GetPayload 读取单个 Span 的完整载荷及其关联的去重 Blob。
func (r *AgentTraceRepository) GetPayload(ctx context.Context, spanID int64) (AgentTracePayload, map[string]json.RawMessage, error) {
	var record AgentTracePayload
	if err := r.db.WithContext(ctx).Where("span_id = ?", spanID).Take(&record).Error; err != nil {
		return AgentTracePayload{}, nil, agentStorageError(err)
	}
	hashes := make([]string, 0, 2)
	if record.SystemBlobHash != nil && *record.SystemBlobHash != "" {
		hashes = append(hashes, *record.SystemBlobHash)
	}
	if record.ToolsBlobHash != nil && *record.ToolsBlobHash != "" {
		hashes = append(hashes, *record.ToolsBlobHash)
	}
	blobs := make(map[string]json.RawMessage, len(hashes))
	if len(hashes) > 0 {
		var rows []AgentTraceBlob
		if err := r.db.WithContext(ctx).Where("sha256 IN ?", hashes).Find(&rows).Error; err != nil {
			return AgentTracePayload{}, nil, agentStorageError(err)
		}
		for _, row := range rows {
			blobs[strings.TrimSpace(row.SHA256)] = row.Content
		}
	}
	return record, blobs, nil
}

// ListRunsBySession 返回单个会话下的全部 Run（按时间正序）及 Span 聚合计数。
func (r *AgentTraceRepository) ListRunsBySession(ctx context.Context, sessionID int64) ([]TraceRunRow, error) {
	var rows []TraceRunRow
	err := r.db.WithContext(ctx).Raw(`
		SELECT
			r.id,
			r.session_id,
			COALESCE(s.title, '') AS session_title,
			r.status,
			r.request,
			r.result,
			r.created_at,
			r.updated_at,
			COALESCE(st.span_count, 0) AS span_count,
			COALESCE(st.tool_calls, 0) AS tool_calls,
			COALESCE(st.compactions, 0) AS compactions,
			COALESCE(st.cost_total, 0) AS cost_total,
			COALESCE(st.error_count, 0) AS error_count,
			COALESCE(st.warning_count, 0) AS warning_count,
			sc.feedback,
			sc.quality
		FROM omw_agent_run r
		LEFT JOIN omw_agent_session s ON s.id = r.session_id
		LEFT JOIN (`+traceRunSpanStats+` WHERE session_id = ? GROUP BY run_id) st ON st.run_id = r.id
		LEFT JOIN (`+traceRunScores+`) sc ON sc.run_id = r.id
		WHERE r.session_id = ?
		ORDER BY r.created_at ASC, r.id ASC
	`, sessionID, sessionID).Scan(&rows).Error
	return rows, agentStorageError(err)
}

// ListRuns 按筛选条件分页查询跨会话 Trace Run 列表。
func (r *AgentTraceRepository) ListRuns(ctx context.Context, filter TraceRunFilter) ([]TraceRunRow, int64, error) {
	limit := filter.Limit
	if limit <= 0 || limit > 100 {
		limit = 30
	}
	offset := filter.Offset
	if offset < 0 {
		offset = 0
	}

	where := []string{"1 = 1"}
	args := make([]any, 0, 8)
	if filter.SessionID > 0 {
		where = append(where, "r.session_id = ?")
		args = append(args, filter.SessionID)
	}
	if filter.Status != "" {
		where = append(where, "r.status = ?")
		args = append(args, filter.Status)
	}
	if filter.ModelID != "" {
		where = append(where, "r.request->>'modelId' = ?")
		args = append(args, filter.ModelID)
	}
	if filter.ToolName != "" {
		where = append(where, "EXISTS (SELECT 1 FROM omw_agent_trace_span ts WHERE ts.run_id = r.id AND ts.kind = 'tool.call' AND ts.name = ?)")
		args = append(args, filter.ToolName)
	}
	if filter.HasCompaction {
		where = append(where, "EXISTS (SELECT 1 FROM omw_agent_trace_span ts WHERE ts.run_id = r.id AND ts.kind = 'compaction')")
	}
	if filter.HasError {
		where = append(where, "(r.status IN ('failed', 'interrupted') OR EXISTS (SELECT 1 FROM omw_agent_trace_span ts WHERE ts.run_id = r.id AND ts.kind <> 'run' AND (ts.status IN ('error', 'interrupted') OR ts.attrs->>'level' = 'error')))")
	}
	if filter.HasWarning {
		where = append(where, "EXISTS (SELECT 1 FROM omw_agent_trace_span ts WHERE ts.run_id = r.id AND ts.kind <> 'run' AND ts.status NOT IN ('error', 'interrupted') AND ts.attrs->>'level' = 'warning')")
	}
	switch filter.Feedback {
	case "positive", "negative":
		value := 1
		if filter.Feedback == "negative" {
			value = 0
		}
		where = append(where, "EXISTS (SELECT 1 FROM omw_agent_trace_score sf WHERE sf.run_id = r.id AND sf.span_id IS NULL AND sf.name = 'user_feedback' AND sf.value = ?)")
		args = append(args, value)
	}
	if q := strings.TrimSpace(filter.Query); q != "" {
		like := "%" + q + "%"
		where = append(where, "(COALESCE(s.title, '') ILIKE ? OR COALESCE(r.request->>'modelId', '') ILIKE ? OR CAST(r.id AS text) LIKE ?)")
		args = append(args, like, like, like)
	}
	whereSQL := strings.Join(where, " AND ")

	var total int64
	countSQL := `
		SELECT COUNT(*)
		FROM omw_agent_run r
		LEFT JOIN omw_agent_session s ON s.id = r.session_id
		WHERE ` + whereSQL
	if err := r.db.WithContext(ctx).Raw(countSQL, args...).Scan(&total).Error; err != nil {
		return nil, 0, agentStorageError(err)
	}

	querySQL := `
		SELECT
			r.id,
			r.session_id,
			COALESCE(s.title, '') AS session_title,
			r.status,
			r.request,
			r.result,
			r.created_at,
			r.updated_at,
			COALESCE(st.span_count, 0) AS span_count,
			COALESCE(st.tool_calls, 0) AS tool_calls,
			COALESCE(st.compactions, 0) AS compactions,
			COALESCE(st.cost_total, 0) AS cost_total,
			COALESCE(st.error_count, 0) AS error_count,
			COALESCE(st.warning_count, 0) AS warning_count,
			sc.feedback,
			sc.quality
		FROM omw_agent_run r
		LEFT JOIN omw_agent_session s ON s.id = r.session_id
		LEFT JOIN (`+traceRunSpanStats+` GROUP BY run_id) st ON st.run_id = r.id
		LEFT JOIN (`+traceRunScores+`) sc ON sc.run_id = r.id
		WHERE ` + whereSQL + `
		ORDER BY r.created_at DESC, r.id DESC
		LIMIT ? OFFSET ?`
	queryArgs := append(append([]any{}, args...), limit, offset)
	var rows []TraceRunRow
	if err := r.db.WithContext(ctx).Raw(querySQL, queryArgs...).Scan(&rows).Error; err != nil {
		return nil, 0, agentStorageError(err)
	}
	return rows, total, nil
}

// OverviewStats 计算全局 Trace 可观测聚合指标与 Top 工具统计。
func (r *AgentTraceRepository) OverviewStats(ctx context.Context, since *time.Time) (TraceOverviewRow, []TraceToolStatRow, error) {
	var row TraceOverviewRow
	whereRun := "1 = 1"
	whereSpan := "1 = 1"
	args := make([]any, 0, 1)
	if since != nil {
		whereRun = "created_at >= ?"
		whereSpan = "started_at >= ?"
		args = append(args, *since)
	}

	if err := r.db.WithContext(ctx).Raw(`
		SELECT
			COUNT(*) AS total_runs,
			COUNT(*) FILTER (WHERE status = 'completed') AS completed_runs,
			COUNT(*) FILTER (WHERE status IN ('failed', 'interrupted')) AS failed_runs,
			COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled_runs,
			COUNT(*) FILTER (WHERE status IN ('pending', 'running')) AS running_runs,
			COALESCE(SUM((result->'usage'->>'inputTokens')::bigint), 0) AS total_input_tokens,
			COALESCE(SUM((result->'usage'->>'outputTokens')::bigint), 0) AS total_output_tokens,
			COALESCE(SUM((result->'usage'->>'cacheReadTokens')::bigint), 0) AS total_cache_read,
			COALESCE(SUM((result->'usage'->>'cacheWriteTokens')::bigint), 0) AS total_cache_write,
			COALESCE(AVG(EXTRACT(EPOCH FROM (updated_at - created_at)) * 1000)::bigint, 0) AS avg_duration_ms,
			COALESCE(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (updated_at - created_at)) * 1000)::bigint, 0) AS p95_duration_ms
		FROM omw_agent_run
		WHERE `+whereRun, args...).Scan(&row).Error; err != nil {
		return TraceOverviewRow{}, nil, agentStorageError(err)
	}

	var spanCounts struct {
		CompactionCount int64
		ToolCallCount   int64
		ToolErrorCount  int64
		TotalCost       float64
	}
	if err := r.db.WithContext(ctx).Raw(`
		SELECT
			COUNT(*) FILTER (WHERE kind = 'compaction') AS compaction_count,
			COUNT(*) FILTER (WHERE kind = 'tool.call') AS tool_call_count,
			COUNT(*) FILTER (WHERE kind = 'tool.call' AND status = 'error') AS tool_error_count,
			COALESCE(SUM((attrs->'cost'->>'total')::float8) FILTER (WHERE kind = 'llm.call'), 0) AS total_cost
		FROM omw_agent_trace_span
		WHERE `+whereSpan, args...).Scan(&spanCounts).Error; err != nil {
		return TraceOverviewRow{}, nil, agentStorageError(err)
	}
	row.CompactionCount = spanCounts.CompactionCount
	row.ToolCallCount = spanCounts.ToolCallCount
	row.ToolErrorCount = spanCounts.ToolErrorCount
	row.TotalCost = spanCounts.TotalCost

	var topTools []TraceToolStatRow
	if err := r.db.WithContext(ctx).Raw(`
		SELECT
			name AS tool_name,
			COALESCE(attrs->>'category', 'tool') AS category,
			COUNT(*) AS call_count,
			COUNT(*) FILTER (WHERE status = 'error') AS error_count,
			COALESCE(AVG(duration_ms)::bigint, 0) AS avg_duration_ms
		FROM omw_agent_trace_span
		WHERE kind = 'tool.call' AND `+whereSpan+`
		GROUP BY name, COALESCE(attrs->>'category', 'tool')
		ORDER BY call_count DESC, avg_duration_ms DESC
		LIMIT 10
	`, args...).Scan(&topTools).Error; err != nil {
		return TraceOverviewRow{}, nil, agentStorageError(err)
	}
	return row, topTools, nil
}
