package agent

type ProbeCheckResponse struct {
	Name      string `json:"name"`
	Status    string `json:"status"`
	TestedAt  string `json:"testedAt"`
	ErrorCode string `json:"errorCode,omitempty"`
	Message   string `json:"message,omitempty"`
}

type ProbeResponse struct {
	AdapterRevision   string               `json:"adapterRevision"`
	Checks            []ProbeCheckResponse `json:"checks"`
	VerificationToken string               `json:"verificationToken,omitempty"`
}
