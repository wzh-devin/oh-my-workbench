package agent

type WorkspaceResponse struct {
	Provider ProviderDetailResponse `json:"provider"`
	Models   []ModelDetailResponse  `json:"models"`
}
