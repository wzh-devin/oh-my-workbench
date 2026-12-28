package auth

type InitializationStatusResponse struct {
	Providers   []string `json:"providers"`
	Initialized bool     `json:"initialized"`
}
