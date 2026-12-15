package agent

import (
	"encoding/json"
	"time"
)

// TraceOverviewResponse 全局 Trace 可观测看板聚合指标。
type TraceOverviewResponse struct {
	TotalRuns         int64   `json:"totalRuns"`
	CompletedRuns     int64   `json:"completedRuns"`
	FailedRuns        int64   `json:"failedRuns"`
	CancelledRuns     int64   `json:"cancelledRuns"`
	RunningRuns       int64   `json:"runningRuns"`
	TotalInputTokens  int64   `json:"totalInputTokens"`
	TotalOutputTokens int64   `json:"totalOutputTokens"`
	TotalCacheRead    int64   `json:"totalCacheRead"`
	TotalCacheWrite   int64   `json:"totalCacheWrite"`
	CacheHitRate      float64 `json:"cacheHitRate"`
	CompactionCount   int64   `json:"compactionCount"`
	ToolCallCount     int64   `json:"toolCallCount"`
	ToolErrorCount    int64   `json:"toolErrorCount"`
	TotalCost         float64 `json:"totalCost"`
	// FeedbackPositive/FeedbackNegative 统计 Run 整体的用户反馈；AvgQuality 是质量评分均值，无评分时为空。
	FeedbackPositive int64               `json:"feedbackPositive"`
	FeedbackNegative int64               `json:"feedbackNegative"`
	AvgQuality       *float64            `json:"avgQuality,omitempty"`
	CostAlert        TraceCostAlert      `json:"costAlert"`
	AvgDurationMs    int64               `json:"avgDurationMs"`
	P95DurationMs    int64               `json:"p95DurationMs"`
	TopTools         []TraceToolStatItem `json:"topTools"`
}

// TraceToolStatItem 工具调用次数与平均耗时统计项。
type TraceToolStatItem struct {
	ToolName      string `json:"toolName"`
	Category      string `json:"category"`
	CallCount     int64  `json:"callCount"`
	ErrorCount    int64  `json:"errorCount"`
	AvgDurationMs int64  `json:"avgDurationMs"`
}

// TraceRunSummaryResponse 单次 Run 在 Trace 列表与会话轨迹中的摘要信息。
type TraceRunSummaryResponse struct {
	ID            int64          `json:"id,string"`
	SessionID     int64          `json:"sessionId,string"`
	SessionTitle  string         `json:"sessionTitle,omitempty"`
	Status        string         `json:"status"`
	ModelID       string         `json:"modelId"`
	ModelConfigID string         `json:"modelConfigId,omitempty"`
	PlanMode      bool           `json:"planMode,omitempty"`
	ErrorCode     string         `json:"errorCode,omitempty"`
	DurationMs    int64          `json:"durationMs"`
	SpanCount     int64          `json:"spanCount"`
	ModelCalls    int64          `json:"modelCalls"`
	ToolCalls     int64          `json:"toolCalls"`
	Compactions   int64          `json:"compactions"`
	CostTotal     float64        `json:"costTotal"`
	ErrorCount    int64          `json:"errorCount"`
	WarningCount  int64          `json:"warningCount"`
	Feedback      *float64       `json:"feedback,omitempty"`
	Quality       *float64       `json:"quality,omitempty"`
	Usage         *UsageResponse `json:"usage,omitempty"`
	CreatedAt     time.Time      `json:"createdAt"`
	UpdatedAt     time.Time      `json:"updatedAt"`
}

// TraceRunListResponse 跨会话 Trace Run 列表响应。
type TraceRunListResponse struct {
	Items []TraceRunSummaryResponse `json:"items"`
	Total int64                     `json:"total"`
}

// TraceSpanResponse 单个执行节点的轻量时间线信息（不含大载荷）。
type TraceSpanResponse struct {
	ID           int64           `json:"id,string"`
	SessionID    int64           `json:"sessionId,string"`
	RunID        int64           `json:"runId,string"`
	ParentSpanID *int64          `json:"parentSpanId,string,omitempty"`
	Seq          int             `json:"seq"`
	TurnIndex    int             `json:"turnIndex"`
	Lane         string          `json:"lane"`
	Kind         string          `json:"kind"`
	Name         string          `json:"name"`
	Status       string          `json:"status"`
	StartedAt    time.Time       `json:"startedAt"`
	EndedAt      *time.Time      `json:"endedAt,omitempty"`
	DurationMs   int64           `json:"durationMs"`
	TTFTMs       *int64          `json:"ttftMs,omitempty"`
	Summary      string          `json:"summary"`
	HasPayload   bool            `json:"hasPayload"`
	Attrs        json.RawMessage `json:"attrs"`
	// Level 是 debug / default / warning / error；StatusMessage 说明非默认级别或终态的原因。
	Level         string `json:"level"`
	StatusMessage string `json:"statusMessage,omitempty"`
}

// TraceSessionResponse 单个会话的完整可追溯轨迹骨架。
type TraceSessionResponse struct {
	SessionID    int64                     `json:"sessionId,string"`
	SessionTitle string                    `json:"sessionTitle"`
	Runs         []TraceRunSummaryResponse `json:"runs"`
	Spans        []TraceSpanResponse       `json:"spans"`
	Scores       []TraceScoreResponse      `json:"scores"`
}

// TraceRunDetailResponse 单次 Run 的完整 Span 列表。
type TraceRunDetailResponse struct {
	Run    TraceRunSummaryResponse `json:"run"`
	Spans  []TraceSpanResponse     `json:"spans"`
	Scores []TraceScoreResponse    `json:"scores"`
}

// TraceSpanPayloadResponse 单个节点的按需完整载荷（自动解引用去重 Blob）。
type TraceSpanPayloadResponse struct {
	SpanID         int64           `json:"spanId,string"`
	RunID          int64           `json:"runId,string"`
	SessionID      int64           `json:"sessionId,string"`
	SystemBlobHash string          `json:"systemBlobHash,omitempty"`
	ToolsBlobHash  string          `json:"toolsBlobHash,omitempty"`
	SystemPrompt   json.RawMessage `json:"systemPrompt,omitempty"`
	ToolSchemas    json.RawMessage `json:"toolSchemas,omitempty"`
	Payload        json.RawMessage `json:"payload"`
	ByteSize       int             `json:"byteSize"`
	Truncated      bool            `json:"truncated"`
}

// TraceCostAlert 是当日（服务器本地时区）模型成本与每日告警阈值；阈值为 0 表示未设置。
type TraceCostAlert struct {
	TodayCost        float64 `json:"todayCost"`
	DailyCostWarning float64 `json:"dailyCostWarning"`
	Exceeded         bool    `json:"exceeded"`
}

// TraceScoreResponse 一条挂在 Run 或 Span 上的评分；SpanID 为空表示评价整次 Run。
type TraceScoreResponse struct {
	ID        int64     `json:"id,string"`
	SessionID int64     `json:"sessionId,string"`
	RunID     int64     `json:"runId,string"`
	SpanID    *int64    `json:"spanId,string,omitempty"`
	Name      string    `json:"name"`
	Value     float64   `json:"value"`
	Comment   string    `json:"comment"`
	Source    string    `json:"source"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// TraceSessionSummaryResponse Trace 会话列表中的一行：跨 Run 汇总用量、成本、错误与反馈。
type TraceSessionSummaryResponse struct {
	SessionID        int64     `json:"sessionId,string"`
	Title            string    `json:"title"`
	RunCount         int64     `json:"runCount"`
	FailedRuns       int64     `json:"failedRuns"`
	FirstRunAt       time.Time `json:"firstRunAt"`
	LastRunAt        time.Time `json:"lastRunAt"`
	InputTokens      int64     `json:"inputTokens"`
	OutputTokens     int64     `json:"outputTokens"`
	CostTotal        float64   `json:"costTotal"`
	ErrorCount       int64     `json:"errorCount"`
	WarningCount     int64     `json:"warningCount"`
	FeedbackPositive int64     `json:"feedbackPositive"`
	FeedbackNegative int64     `json:"feedbackNegative"`
}

// TraceSessionListResponse Trace 会话分页列表。
type TraceSessionListResponse struct {
	Items []TraceSessionSummaryResponse `json:"items"`
	Total int64                         `json:"total"`
}

// TraceSettingsResponse 成本告警阈值（USD，0 表示不告警）与设置版本。
type TraceSettingsResponse struct {
	RunCostWarning   float64 `json:"runCostWarning"`
	DailyCostWarning float64 `json:"dailyCostWarning"`
	Version          int     `json:"version"`
}
