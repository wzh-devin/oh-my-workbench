package agent

// SaveTraceScoreRequest 为一次 Run 或其中的单个 Span 提交评分；同一目标与评分名重复提交即覆盖。
type SaveTraceScoreRequest struct {
	RunID   int64   `json:"runId,string" binding:"required,min=1"`
	SpanID  *int64  `json:"spanId,string" binding:"omitempty,min=1"`
	Name    string  `json:"name" binding:"required,oneof=user_feedback quality"`
	Value   float64 `json:"value"`
	Comment string  `json:"comment" binding:"max=2000"`
}

// DeleteTraceScoreRequest 删除一条评分。
type DeleteTraceScoreRequest struct {
	ID int64 `json:"id,string" binding:"required,min=1"`
}

// SaveTraceSettingsRequest 保存成本告警阈值（USD）；0 表示不告警。
type SaveTraceSettingsRequest struct {
	RunCostWarning   float64 `json:"runCostWarning" binding:"min=0"`
	DailyCostWarning float64 `json:"dailyCostWarning" binding:"min=0"`
	Version          int     `json:"version" binding:"min=0"`
}
