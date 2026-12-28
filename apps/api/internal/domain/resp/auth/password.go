package auth

type SecurityStateResponse struct {
	Providers   map[string]ProviderState `json:"providers"`
	PasswordSet bool                     `json:"passwordSet"`
}

type ProviderState struct {
	Configured bool   `json:"configured"`
	Account    string `json:"account"`
}
