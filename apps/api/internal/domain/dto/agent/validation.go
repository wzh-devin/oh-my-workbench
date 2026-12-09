package agent

import (
	"strings"
	"time"
	"unicode"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
)

// Validate 在公开投影和签发前验证 Runtime 结果结构。
func (r TestResult) Validate(expected ...string) error {
	if len(r.AdapterRevision) == 0 || len(r.AdapterRevision) > 128 || strings.IndexFunc(r.AdapterRevision, unicode.IsControl) >= 0 || len(r.Checks) != len(expected) {
		return agent_domain.ErrUnavailable
	}
	names := make(map[string]bool, len(expected))
	for _, name := range expected {
		names[name] = true
	}
	for _, check := range r.Checks {
		if !names[check.Name] {
			return agent_domain.ErrUnavailable
		}
		delete(names, check.Name)
		if _, err := time.Parse(time.RFC3339Nano, check.TestedAt); err != nil {
			return agent_domain.ErrUnavailable
		}
		switch check.Status {
		case "passed":
			if check.ErrorCode != "" || check.Message != "" {
				return agent_domain.ErrUnavailable
			}
		case "failed":
			if len(check.ErrorCode) == 0 || len(check.ErrorCode) > 64 || len(check.Message) == 0 || len(check.Message) > 512 || strings.IndexFunc(check.Message, unicode.IsControl) >= 0 {
				return agent_domain.ErrUnavailable
			}
		default:
			return agent_domain.ErrUnavailable
		}
	}
	return nil
}
