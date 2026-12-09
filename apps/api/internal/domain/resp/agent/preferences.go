package agent

type PreferencesResponse struct {
	DefaultModelID *int64 `json:"defaultModelId,string"`
	Version        int    `json:"version"`
}
