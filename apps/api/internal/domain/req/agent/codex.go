package agent

// StartCodexLoginRequest 对已有服务商重新授权时携带编辑版本。
type StartCodexLoginRequest struct {
	ID      *int64 `json:"id,string" binding:"omitempty,min=1"`
	Version *int   `json:"version" binding:"omitempty,min=1"`
	Name    string `json:"name" binding:"required,max=100"`
}

type PollCodexLoginRequest struct {
	FlowID string `json:"flowId" binding:"required,max=64"`
}
