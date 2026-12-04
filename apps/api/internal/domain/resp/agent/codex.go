package agent

type CodexDeviceResponse struct {
	FlowID          string `json:"flowId"`
	UserCode        string `json:"userCode"`
	VerificationURL string `json:"verificationUrl"`
	PollAfterMs     int64  `json:"pollAfterMs"`
}

// CodexLoginResponse 返回一次轮询的等待时间，或已保存服务商的公开详情。
type CodexLoginResponse struct {
	PollAfterMs int64                   `json:"pollAfterMs,omitempty"`
	Provider    *ProviderDetailResponse `json:"provider,omitempty"`
}
