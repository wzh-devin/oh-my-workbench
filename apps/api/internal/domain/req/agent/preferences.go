package agent

type SavePreferencesRequest struct {
	DefaultModelID *int64 `json:"defaultModelId,string" binding:"omitempty,min=1"`
	Version        int    `json:"version" binding:"min=0"`
}
