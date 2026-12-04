package mapping

import (
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

//go:generate go tool goverter gen .

// goverter:converter
// goverter:output:file ./provider_generated.go
// goverter:output:format function
// goverter:skipCopySameType
// goverter:useEmptyOnNil
type ProviderMapper interface {
	// goverter:map CredentialCiphertext CredentialConfigured | credentialConfigured
	Provider(repository.AgentModelProvider) agent_resp.ProviderResponse
	Providers([]repository.AgentModelProvider) []agent_resp.ProviderResponse
	// goverter:ignore Status Reasoning
	Model(repository.AgentModel) agent_resp.ModelResponse
}

func credentialConfigured(ciphertext []byte) bool {
	return len(ciphertext) > 0
}
