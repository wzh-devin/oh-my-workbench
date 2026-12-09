package mapping

import (
	"time"

	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

// goverter:converter
// goverter:output:file ./session_generated.go
// goverter:output:format function
// goverter:skipCopySameType
// goverter:useEmptyOnNil
// goverter:extend sessionTime
type SessionMapper interface {
	// goverter:default github.com/devin/oh-my-workbench/api/internal/repository:AgentSessionInit
	// goverter:default:update yes
	// goverter:map ClientRequestID CreateRequestID
	// goverter:ignore ID Title Version LastMessageSeq LastEventSeq Config ArchivedAt CreatedAt UpdatedAt
	SessionRecord(agent_req.SaveSessionRequest) repository.AgentSession

	Session(repository.AgentSession) agent_resp.SessionResponse
	Sessions([]repository.AgentSession) []agent_resp.SessionResponse

	// goverter:map Content Parts | messageParts
	// goverter:map Content DurationMs | messageDurationMs
	// goverter:ignore IsPlan PlanSteps ErrorCode
	Message(repository.AgentMessage) (agent_resp.MessageResponse, error)
	Messages([]repository.AgentMessage) ([]agent_resp.MessageResponse, error)

	// goverter:ignore PendingApproval PlanMode
	ActiveRun(*repository.AgentRun) *agent_resp.ActiveRunResponse
}

// sessionTime 避免多个转换器在同一包生成重名的时间转换辅助函数。
func sessionTime(value time.Time) time.Time { return value }
