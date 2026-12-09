package agent

type TestCheckResponse struct {
	Name      string `json:"name"`
	Status    string `json:"status"`
	TestedAt  string `json:"testedAt"`
	ErrorCode string `json:"errorCode,omitempty"`
	Message   string `json:"message,omitempty"`
}

type TestResponse struct {
	AdapterRevision   string               `json:"adapterRevision"`
	Checks            []TestCheckResponse `json:"checks"`
	VerificationToken string               `json:"verificationToken,omitempty"`
}
