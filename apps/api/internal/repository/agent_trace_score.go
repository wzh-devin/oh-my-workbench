package repository

import (
	"context"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
)

// AgentTraceScore 是挂在 Run 或单个 Span 上的一条评分。
type AgentTraceScore struct {
	ID        int64 `gorm:"primaryKey;autoIncrement:false"`
	SessionID int64
	RunID     int64
	SpanID    *int64
	Name      string
	Value     float64
	Comment   string
	Source    string
	CreatedAt time.Time
	UpdatedAt time.Time
}

func (AgentTraceScore) TableName() string { return "omw_agent_trace_score" }

// TraceSessionRow 是 Trace 会话列表的聚合行。
type TraceSessionRow struct {
	SessionID        int64
	Title            string
	RunCount         int64
	FailedRuns       int64
	FirstRunAt       time.Time
	LastRunAt        time.Time
	InputTokens      int64
	OutputTokens     int64
	CostTotal        float64
	ErrorCount       int64
	WarningCount     int64
	FeedbackPositive int64
	FeedbackNegative int64
}

// traceRunSpanStats 按 Run 聚合 Span：成本只取模型调用；错误与告警不计根节点，口径与单 Run 详情一致。
const traceRunSpanStats = `
	SELECT
		run_id,
		COUNT(*) AS span_count,
		COUNT(*) FILTER (WHERE kind = 'tool.call') AS tool_calls,
		COUNT(*) FILTER (WHERE kind = 'compaction') AS compactions,
		SUM((attrs->'cost'->>'total')::float8) FILTER (WHERE kind = 'llm.call') AS cost_total,
		COUNT(*) FILTER (WHERE kind <> 'run' AND (status IN ('error', 'interrupted') OR attrs->>'level' = 'error')) AS error_count,
		COUNT(*) FILTER (WHERE kind <> 'run' AND status NOT IN ('error', 'interrupted') AND attrs->>'level' = 'warning') AS warning_count
	FROM omw_agent_trace_span`

// traceRunScores 取每个 Run 整体的用户反馈与质量评分（Span 级评分不参与）。
const traceRunScores = `
	SELECT
		run_id,
		MAX(value) FILTER (WHERE name = 'user_feedback') AS feedback,
		MAX(value) FILTER (WHERE name = 'quality') AS quality
	FROM omw_agent_trace_score
	WHERE span_id IS NULL
	GROUP BY run_id`

// UpsertScore 写入评分；同一 Run、Span、评分名与来源已存在时覆盖取值与备注。
func (r *AgentTraceRepository) UpsertScore(ctx context.Context, score AgentTraceScore) (AgentTraceScore, error) {
	var saved AgentTraceScore
	err := r.db.WithContext(ctx).Raw(`
		INSERT INTO omw_agent_trace_score (id, session_id, run_id, span_id, name, value, comment, source, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (run_id, COALESCE(span_id, 0), name, source)
		DO UPDATE SET value = EXCLUDED.value, comment = EXCLUDED.comment, updated_at = EXCLUDED.updated_at
		RETURNING *`,
		score.ID, score.SessionID, score.RunID, score.SpanID, score.Name, score.Value, score.Comment, score.Source,
		score.CreatedAt, score.UpdatedAt,
	).Scan(&saved).Error
	return saved, agentStorageError(err)
}

// DeleteScore 删除一条评分；不存在时返回 ErrNotFound。
func (r *AgentTraceRepository) DeleteScore(ctx context.Context, id int64) error {
	result := r.db.WithContext(ctx).Where("id = ?", id).Delete(&AgentTraceScore{})
	if result.Error != nil {
		return agentStorageError(result.Error)
	}
	if result.RowsAffected == 0 {
		return agent_domain.ErrNotFound
	}
	return nil
}

// ListScoresBySession 返回会话下全部评分（按创建时间正序）。
func (r *AgentTraceRepository) ListScoresBySession(ctx context.Context, sessionID int64) ([]AgentTraceScore, error) {
	var rows []AgentTraceScore
	err := r.db.WithContext(ctx).Where("session_id = ?", sessionID).Order("created_at ASC, id ASC").Find(&rows).Error
	return rows, agentStorageError(err)
}

// ListScoresByRun 返回单次 Run 的全部评分。
func (r *AgentTraceRepository) ListScoresByRun(ctx context.Context, runID int64) ([]AgentTraceScore, error) {
	var rows []AgentTraceScore
	err := r.db.WithContext(ctx).Where("run_id = ?", runID).Order("created_at ASC, id ASC").Find(&rows).Error
	return rows, agentStorageError(err)
}

// RunCost 汇总一次 Run 内全部模型调用的成本（USD）。
func (r *AgentTraceRepository) RunCost(ctx context.Context, runID int64) (float64, error) {
	var cost float64
	err := r.db.WithContext(ctx).Raw(`
		SELECT COALESCE(SUM((attrs->'cost'->>'total')::float8), 0)
		FROM omw_agent_trace_span
		WHERE run_id = ? AND kind = 'llm.call'`, runID).Scan(&cost).Error
	return cost, agentStorageError(err)
}

// CostSince 汇总某一时刻以来全部模型调用的成本（USD）。
func (r *AgentTraceRepository) CostSince(ctx context.Context, since time.Time) (float64, error) {
	var cost float64
	err := r.db.WithContext(ctx).Raw(`
		SELECT COALESCE(SUM((attrs->'cost'->>'total')::float8), 0)
		FROM omw_agent_trace_span
		WHERE kind = 'llm.call' AND started_at >= ?`, since).Scan(&cost).Error
	return cost, agentStorageError(err)
}

// ListSessions 按最近一次 Run 倒序分页列出有执行记录的会话及其用量、成本、错误与反馈汇总。
func (r *AgentTraceRepository) ListSessions(ctx context.Context, query string, limit, offset int) ([]TraceSessionRow, int64, error) {
	where, args := "1 = 1", []any{}
	if q := strings.TrimSpace(query); q != "" {
		where, args = "(s.title ILIKE ? OR CAST(s.id AS text) LIKE ?)", []any{"%" + q + "%", "%" + q + "%"}
	}
	var total int64
	if err := r.db.WithContext(ctx).Raw(`
		SELECT COUNT(*) FROM omw_agent_session s
		WHERE EXISTS (SELECT 1 FROM omw_agent_run r WHERE r.session_id = s.id) AND `+where, args...).
		Scan(&total).Error; err != nil {
		return nil, 0, agentStorageError(err)
	}
	var rows []TraceSessionRow
	err := r.db.WithContext(ctx).Raw(`
		SELECT
			s.id AS session_id,
			s.title,
			COUNT(r.id) AS run_count,
			COUNT(r.id) FILTER (WHERE r.status IN ('failed', 'interrupted')) AS failed_runs,
			MIN(r.created_at) AS first_run_at,
			MAX(r.created_at) AS last_run_at,
			COALESCE(SUM(
				COALESCE((r.result->'usage'->>'inputTokens')::bigint, 0) +
				COALESCE((r.result->'usage'->>'cacheReadTokens')::bigint, 0) +
				COALESCE((r.result->'usage'->>'cacheWriteTokens')::bigint, 0)
			), 0) AS input_tokens,
			COALESCE(SUM((r.result->'usage'->>'outputTokens')::bigint), 0) AS output_tokens,
			COALESCE(SUM(st.cost_total), 0) AS cost_total,
			COALESCE(SUM(st.error_count), 0) AS error_count,
			COALESCE(SUM(st.warning_count), 0) AS warning_count,
			COUNT(*) FILTER (WHERE sc.feedback = 1) AS feedback_positive,
			COUNT(*) FILTER (WHERE sc.feedback = 0) AS feedback_negative
		FROM omw_agent_session s
		JOIN omw_agent_run r ON r.session_id = s.id
		LEFT JOIN (`+traceRunSpanStats+` GROUP BY run_id) st ON st.run_id = r.id
		LEFT JOIN (`+traceRunScores+`) sc ON sc.run_id = r.id
		WHERE `+where+`
		GROUP BY s.id, s.title
		ORDER BY MAX(r.created_at) DESC, s.id DESC
		LIMIT ? OFFSET ?`, append(args, limit, offset)...).Scan(&rows).Error
	return rows, total, agentStorageError(err)
}

// SpanInRun 判断 Span 是否属于指定 Run。
func (r *AgentTraceRepository) SpanInRun(ctx context.Context, spanID, runID int64) (bool, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&AgentTraceSpan{}).Where("id = ? AND run_id = ?", spanID, runID).Count(&count).Error
	return count > 0, agentStorageError(err)
}

// TraceScoreStats 是概览中 Run 整体评分的汇总。
type TraceScoreStats struct {
	FeedbackPositive int64
	FeedbackNegative int64
	AvgQuality       *float64
}

// ScoreStats 汇总 since 之后创建的 Run 上的用户反馈与质量评分；since 为空表示全部。
func (r *AgentTraceRepository) ScoreStats(ctx context.Context, since *time.Time) (TraceScoreStats, error) {
	where, args := "1 = 1", []any{}
	if since != nil {
		where, args = "r.created_at >= ?", []any{*since}
	}
	var stats TraceScoreStats
	err := r.db.WithContext(ctx).Raw(`
		SELECT
			COUNT(*) FILTER (WHERE sc.name = 'user_feedback' AND sc.value = 1) AS feedback_positive,
			COUNT(*) FILTER (WHERE sc.name = 'user_feedback' AND sc.value = 0) AS feedback_negative,
			AVG(sc.value) FILTER (WHERE sc.name = 'quality') AS avg_quality
		FROM omw_agent_trace_score sc
		JOIN omw_agent_run r ON r.id = sc.run_id
		WHERE sc.span_id IS NULL AND `+where, args...).Scan(&stats).Error
	return stats, agentStorageError(err)
}
