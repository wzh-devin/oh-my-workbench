package chat

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"strconv"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

const maxRunOutputBytes = 128 << 10

// storedRunRequest 持久化在 omw_agent_run.request 中的不可变调用快照。
type storedRunRequest struct {
	SchemaVersion          int    `json:"schemaVersion"`
	RequestHash            string `json:"requestHash"`
	ModelConfigID          string `json:"modelConfigId"`
	ModelID                string `json:"modelId"`
	ModelConfigRevision    int32  `json:"modelConfigRevision"`
	ProviderConfigRevision int32  `json:"providerConfigRevision"`
	ContextLastMessageSeq  int64  `json:"contextLastMessageSeq"`
}

// runAccumulator 纯内存累加单次 Run 的流式事件，校验序号连续性并收敛终态结果。
type runAccumulator struct {
	status       string
	text         string
	finishReason string
	errorCode    string
	lastSeq      int64
	inputTokens  int64
	outputTokens int64
	cacheRead    int64
	cacheWrite   int64
}

// accept 按序消费一条 Runtime 事件；序号断层、终态后再来事件或输出超限时返回错误。
func (a *runAccumulator) accept(event agent_dto.RunEvent) error {
	if event.Seq != a.lastSeq+1 || a.status != "" || (a.lastSeq == 0 && event.Type != agent_domain.RuntimeEventStarted) {
		return agent_domain.ErrUnavailable
	}
	a.lastSeq = event.Seq

	switch event.Type {
	case agent_domain.RuntimeEventStarted, agent_domain.RuntimeEventMessageEnd:
	case agent_domain.RuntimeEventTextDelta:
		// 思考模型可能先占用靠前的 contentIndex，仅拒绝负数下标与超长输出。
		if event.PartIndex < 0 || len(a.text)+len(event.Text) > maxRunOutputBytes {
			return agent_domain.ErrUnavailable
		}
		a.text += event.Text
	case agent_domain.RuntimeEventUsage:
		a.inputTokens, a.outputTokens = event.InputTokens, event.OutputTokens
		a.cacheRead, a.cacheWrite = event.CacheRead, event.CacheWrite
	case agent_domain.RuntimeEventCompleted:
		a.status, a.finishReason = agent_domain.RunStatusCompleted, event.FinishReason
	case agent_domain.RuntimeEventFailed:
		a.status, a.errorCode = agent_domain.RunStatusFailed, event.Code
	case agent_domain.RuntimeEventCancelled:
		a.status = agent_domain.RunStatusCancelled
	default:
		return agent_domain.ErrUnavailable
	}
	return nil
}

// markInterrupted 在传输异常或遗留恢复时将未终结的 Run 收敛为中断状态。
func (a *runAccumulator) markInterrupted() {
	a.status = agent_domain.RunStatusInterrupted
	a.errorCode = agent_domain.RunErrorCodeInterrupted
}

// finalText 返回落盘展示的助手文本；非完成态且无部分文本时补默认提示。
func (a *runAccumulator) finalText() string {
	if a.text != "" || a.status == agent_domain.RunStatusCompleted {
		return a.text
	}
	switch a.status {
	case agent_domain.RunStatusCancelled:
		return "已停止生成"
	case agent_domain.RunStatusFailed:
		return "模型调用失败，请重试"
	default:
		return "生成中断，请重试"
	}
}

// marshalResult 序列化 omw_agent_run.result 的结构化检查点与用量结果。
func (a *runAccumulator) marshalResult() (json.RawMessage, error) {
	return json.Marshal(map[string]any{
		"schemaVersion":  1,
		"lastRuntimeSeq": a.lastSeq,
		"finishReason":   a.finishReason,
		"errorCode":      a.errorCode,
		"usage": map[string]int64{
			"inputTokens":      a.inputTokens,
			"outputTokens":     a.outputTokens,
			"cacheReadTokens":  a.cacheRead,
			"cacheWriteTokens": a.cacheWrite,
		},
	})
}

// requestHash 计算发送命令的幂等摘要，用于区分重发与键冲突。
func requestHash(input agent_req.SendMessageRequest) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strconv.FormatInt(input.ModelConfigID, 10)+"\x00"+input.Text)))
}

// isSameRequest 判断已有 Run 的请求摘要是否与当前发送命令一致。
func isSameRequest(record repository.AgentRun, hash string) bool {
	var request storedRunRequest
	return json.Unmarshal(record.Request, &request) == nil &&
		request.SchemaVersion == 1 &&
		request.RequestHash == hash
}
