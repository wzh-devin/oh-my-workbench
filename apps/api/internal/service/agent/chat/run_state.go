package chat

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"strconv"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/agent/mapping"
)

const (
	maxRunOutputBytes  = 128 << 10
	maxToolOutputBytes = 32 << 10
)

// storedRunRequest 持久化在 omw_agent_run.request 中的不可变调用快照。
type storedRunRequest struct {
	SchemaVersion          int      `json:"schemaVersion"`
	RequestHash            string   `json:"requestHash"`
	ModelConfigID          string   `json:"modelConfigId"`
	ModelID                string   `json:"modelId"`
	ModelConfigRevision    int32    `json:"modelConfigRevision"`
	ProviderConfigRevision int32    `json:"providerConfigRevision"`
	ContextLastMessageSeq  int64    `json:"contextLastMessageSeq"`
	PlanMode               bool     `json:"planMode,omitempty"`
	PlanRunID              *int64   `json:"planRunId,omitempty"`
	DiscardPlan            bool     `json:"discardPlan,omitempty"`
	PlanSteps              []string `json:"planSteps,omitempty"`
	TimeoutMs              int64    `json:"timeoutMs,omitempty"`
}

type storedRunResult struct {
	PlanReady      bool     `json:"planReady"`
	PlanStepStates []string `json:"planStepStates"`
	ErrorCode      string   `json:"errorCode"`
	Usage          runUsage `json:"usage"`
}

// runUsage 持久化在 Run.result.usage 中。四类 token 为本 Run 全部模型调用的累计消耗；
// ContextTokens 为最后一次调用的提示与输出之和，即该 Run 结束时会话占用的上下文。
// 提示总量 = InputTokens + CacheReadTokens + CacheWriteTokens（InputTokens 不含缓存部分）。
type runUsage struct {
	InputTokens      int64 `json:"inputTokens"`
	OutputTokens     int64 `json:"outputTokens"`
	CacheReadTokens  int64 `json:"cacheReadTokens"`
	CacheWriteTokens int64 `json:"cacheWriteTokens"`
	ContextTokens    int64 `json:"contextTokens"`
	ContextWindow    int64 `json:"contextWindow"`
	ModelCalls       int64 `json:"modelCalls"`
	// ModelConfigID 是执行该 Run 的模型配置；上下文窗口与 token 计量都依赖具体模型，切换模型后需据此区分。
	ModelConfigID string `json:"modelConfigId,omitempty"`
}

// add 累计一次模型调用的用量，并以它更新当前上下文占用。
func (u *runUsage) add(event agent_dto.RunEvent) {
	u.InputTokens += event.InputTokens
	u.OutputTokens += event.OutputTokens
	u.CacheReadTokens += event.CacheRead
	u.CacheWriteTokens += event.CacheWrite
	u.ContextTokens = event.InputTokens + event.CacheRead + event.CacheWrite + event.OutputTokens
	u.ContextWindow = event.ContextWindow
	u.ModelCalls++
}

// response 投影为对外用量；没有任何消耗时返回 nil。早期 Run 只记录了最后一次调用且没有调用计数，
// 这时四类 token 即最后一次调用，可据此还原上下文占用。
func (u runUsage) response() *agent_resp.UsageResponse {
	if u.InputTokens+u.OutputTokens+u.CacheReadTokens+u.CacheWriteTokens == 0 {
		return nil
	}
	if u.ModelCalls == 0 && u.ContextTokens == 0 {
		u.ContextTokens = u.InputTokens + u.CacheReadTokens + u.CacheWriteTokens + u.OutputTokens
	}
	value := agent_resp.UsageResponse(u)
	return &value
}

// runAccumulator 纯内存按时间顺序累加单次 Run 的文本片段与工具调用，校验序号连续性并收敛终态结果。
type runAccumulator struct {
	planMode       bool
	planStepStates []string
	startedAt      time.Time
	status         string
	finishReason   string
	errorCode      string
	lastSeq        int64
	totalTextBytes int
	usage          runUsage
	parts          []mapping.StoredPart
	toolCallIndex  map[string]int
}

// accept 按序消费一条 Runtime 事件；序号断层、终态后再来事件或输出超限时返回错误。
func (a *runAccumulator) accept(event agent_dto.RunEvent) error {
	if event.Seq != a.lastSeq+1 || a.status != "" || (a.lastSeq == 0 && event.Type != agent_domain.RuntimeEventStarted) {
		return agent_domain.ErrUnavailable
	}
	a.lastSeq = event.Seq

	switch event.Type {
	case agent_domain.RuntimeEventStarted:
		if a.startedAt.IsZero() {
			a.startedAt = time.Now().UTC()
		}
	case agent_domain.RuntimeEventMessageEnd:
	case agent_domain.RuntimeEventPlanStep:
		if event.PlanStep < 1 || event.PlanStep > len(a.planStepStates) || !validPlanStepStatus(event.StepStatus) {
			return agent_domain.ErrUnavailable
		}
		a.planStepStates[event.PlanStep-1] = event.StepStatus
	case agent_domain.RuntimeEventToolPreparing:
		a.prepareTool(event.ToolCallID, event.ToolName)
	case agent_domain.RuntimeEventToolStart:
		a.upsertToolStart(event.ToolCallID, event.ToolName, event.ToolArgs)
	case agent_domain.RuntimeEventToolUpdate:
		a.appendToolChunk(event.ToolCallID, event.ToolName, event.ToolChunk)
	case agent_domain.RuntimeEventToolEnd:
		a.finishToolCall(event.ToolCallID, event.ToolName, event.ToolOutput, event.ToolIsError)
	case agent_domain.RuntimeEventTextDelta:
		// 思考模型可能先占用靠前的 contentIndex，仅拒绝负数下标与超长输出。
		if event.PartIndex < 0 || a.totalTextBytes+len(event.Text) > maxRunOutputBytes {
			return agent_domain.ErrUnavailable
		}
		a.appendTextDelta(event.Text)
	case agent_domain.RuntimeEventUsage:
		a.usage.add(event)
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

// prepareTool 展示开始组装参数的工具，真实开始后仍使用同一个调用 ID。
func (a *runAccumulator) prepareTool(toolCallID, toolName string) {
	if toolCallID == "" {
		return
	}
	idx := a.ensureToolCall(toolCallID, toolName)
	if a.parts[idx].Status == "" {
		a.parts[idx].Status = "preparing"
	}
}

// appendTextDelta 将文本增量追加到末尾文本片段；若末尾不是文本片段（如刚发生工具调用），则开启新的文本片段以保留时间顺序。
func (a *runAccumulator) appendTextDelta(delta string) {
	if delta == "" {
		return
	}
	a.totalTextBytes += len(delta)
	if n := len(a.parts); n > 0 && a.parts[n-1].Type == agent_domain.PartTypeText && a.parts[n-1].Text != nil {
		updated := *a.parts[n-1].Text + delta
		a.parts[n-1].Text = &updated
		return
	}
	text := delta
	a.parts = append(a.parts, mapping.StoredPart{
		Type: agent_domain.PartTypeText,
		Text: &text,
	})
}

// ensureToolCall 固定调用首次出现时可确认的步骤归属，供实时事件和快照回放共用。
func (a *runAccumulator) ensureToolCall(toolCallID, toolName string) int {
	if a.toolCallIndex == nil {
		a.toolCallIndex = make(map[string]int)
	}
	if idx, ok := a.toolCallIndex[toolCallID]; ok {
		return idx
	}
	idx := len(a.parts)
	a.toolCallIndex[toolCallID] = idx
	a.parts = append(a.parts, mapping.StoredPart{
		Type:       agent_domain.PartTypeToolCall,
		ToolCallID: toolCallID,
		ToolName:   toolName,
		PlanStep:   a.singleActivePlanStep(),
	})
	return idx
}

// singleActivePlanStep 仅在一个步骤执行时关联工具，并行期间保留为本轮活动。
func (a *runAccumulator) singleActivePlanStep() int {
	step := 0
	for i, status := range a.planStepStates {
		if status != "in_progress" {
			continue
		}
		if step != 0 {
			return 0
		}
		step = i + 1
	}
	return step
}

// toolPlanStep 返回已记录的归属，后续状态事件不会重新选择步骤。
func (a *runAccumulator) toolPlanStep(toolCallID string) int {
	if index, ok := a.toolCallIndex[toolCallID]; ok {
		return a.parts[index].PlanStep
	}
	return 0
}

func (a *runAccumulator) upsertToolStart(toolCallID, toolName, argsJSON string) {
	if toolCallID == "" {
		return
	}
	idx := a.ensureToolCall(toolCallID, toolName)
	a.parts[idx].Status = "running"
	if toolName != "" {
		a.parts[idx].ToolName = toolName
	}
	if argsJSON != "" {
		a.parts[idx].ArgsJSON = argsJSON
	}
}

func (a *runAccumulator) appendToolChunk(toolCallID, toolName, chunk string) {
	if toolCallID == "" || chunk == "" {
		return
	}
	idx := a.ensureToolCall(toolCallID, toolName)
	if a.parts[idx].Status == "" {
		a.parts[idx].Status = "running"
	}
	a.parts[idx].Output = appendCapped(a.parts[idx].Output, chunk, maxToolOutputBytes)
}

func (a *runAccumulator) finishToolCall(toolCallID, toolName, output string, isError bool) {
	if toolCallID == "" {
		return
	}
	idx := a.ensureToolCall(toolCallID, toolName)
	if toolName != "" {
		a.parts[idx].ToolName = toolName
	}
	if output != "" {
		a.parts[idx].Output = capString(output, maxToolOutputBytes)
	}
	a.parts[idx].IsError = isError
	a.parts[idx].Status = "completed"
	if isError {
		a.parts[idx].Status = "error"
	}
}

func appendCapped(existing, chunk string, limit int) string {
	if len(existing) >= limit {
		return existing
	}
	remaining := limit - len(existing)
	if len(chunk) <= remaining {
		return existing + chunk
	}
	return existing + chunk[:remaining]
}

func capString(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	return value[:limit]
}

// durationMs 计算单次 Run 从开始到结束的耗时（毫秒）。
func (a *runAccumulator) durationMs(now time.Time) int64 {
	if a.startedAt.IsZero() {
		return 0
	}
	d := now.Sub(a.startedAt).Milliseconds()
	if d < 0 {
		return 0
	}
	return d
}

// markInterrupted 在传输异常或遗留恢复时将未终结的 Run 收敛为中断状态。
func (a *runAccumulator) markInterrupted() {
	a.status = agent_domain.RunStatusInterrupted
	a.errorCode = agent_domain.RunErrorCodeInterrupted
}

// 未产生正文的终态助手消息使用的界面提示。它们只面向用户，构建模型上下文时按 isFallbackText 排除。
const (
	fallbackCancelled       = "已停止生成"
	fallbackTimeout         = "执行超时"
	fallbackContextTooLarge = "输入超出模型上下文窗口，请精简内容或新建会话"
	fallbackFailed          = "模型调用失败，请重试"
	fallbackInterrupted     = "生成中断，请重试"
)

// isFallbackText 判断文本是否为终态兜底提示，而非模型实际输出。
func isFallbackText(text string) bool {
	switch text {
	case fallbackCancelled, fallbackTimeout, fallbackContextTooLarge, fallbackFailed, fallbackInterrupted:
		return true
	}
	return false
}

// fallbackText 返回非完成态且尚无任何文本时的兜底提示文案。
func (a *runAccumulator) fallbackText() string {
	if a.status == agent_domain.RunStatusCompleted {
		return ""
	}
	switch a.status {
	case agent_domain.RunStatusCancelled:
		return fallbackCancelled
	case agent_domain.RunStatusFailed:
		switch a.errorCode {
		case agent_domain.RunErrorCodeTimeout:
			return fallbackTimeout
		case agent_domain.RunErrorCodeContextTooLarge:
			return fallbackContextTooLarge
		}
		return fallbackFailed
	default:
		return fallbackInterrupted
	}
}

// finalText 返回终态事件兜底展示的最终文本片段（取最后一个工具调用之后的文本，若无则取末尾文本或错误兜底文案）。
func (a *runAccumulator) finalText() string {
	lastTool := -1
	for i, part := range a.parts {
		if part.Type == agent_domain.PartTypeToolCall {
			lastTool = i
		}
	}
	for i := len(a.parts) - 1; i > lastTool; i-- {
		if a.parts[i].Type == agent_domain.PartTypeText && a.parts[i].Text != nil && *a.parts[i].Text != "" {
			return *a.parts[i].Text
		}
	}
	if a.totalTextBytes > 0 {
		for i := len(a.parts) - 1; i >= 0; i-- {
			if a.parts[i].Type == agent_domain.PartTypeText && a.parts[i].Text != nil && *a.parts[i].Text != "" {
				return *a.parts[i].Text
			}
		}
	}
	return a.fallbackText()
}

// finalParts 返回按时间顺序排列的落盘片段列表；非完成态且无任何文本时追加兜底提示。
func (a *runAccumulator) finalParts() []mapping.StoredPart {
	parts := make([]mapping.StoredPart, len(a.parts))
	copy(parts, a.parts)
	for i := range parts {
		if parts[i].Status == "preparing" || parts[i].Status == "running" {
			parts[i].Status = "interrupted"
		}
	}
	if a.totalTextBytes == 0 {
		if fb := a.fallbackText(); fb != "" {
			parts = append(parts, mapping.StoredPart{
				Type: agent_domain.PartTypeText,
				Text: &fb,
			})
		} else if len(parts) == 0 {
			empty := ""
			parts = append(parts, mapping.StoredPart{
				Type: agent_domain.PartTypeText,
				Text: &empty,
			})
		}
	}
	return parts
}

// marshalResult 序列化 omw_agent_run.result 的结构化检查点与用量结果。
func (a *runAccumulator) marshalResult(durationMs int64, planReady bool) (json.RawMessage, error) {
	result := map[string]any{
		"schemaVersion":  1,
		"lastRuntimeSeq": a.lastSeq,
		"finishReason":   a.finishReason,
		"errorCode":      a.errorCode,
		"durationMs":     durationMs,
		"usage":          a.usage,
	}
	if planReady {
		result["planReady"] = true
	}
	if len(a.planStepStates) > 0 {
		result["planStepStates"] = a.planStepStates
	}
	return json.Marshal(result)
}

// applyReasoningEffort 将本次对话选择的推理强度覆盖到发往 Runtime 的模型配置快照中。
func applyReasoningEffort(raw json.RawMessage, effort string) json.RawMessage {
	if effort == "" {
		return raw
	}
	root := make(map[string]any)
	if len(raw) > 0 && json.Unmarshal(raw, &root) != nil {
		return raw
	}
	defaults, ok := root["defaults"].(map[string]any)
	if !ok || defaults == nil {
		defaults = make(map[string]any)
	}
	defaults["reasoningEffort"] = effort
	root["defaults"] = defaults
	encoded, err := json.Marshal(root)
	if err != nil {
		return raw
	}
	return encoded
}

// requestHash 计算发送命令的幂等摘要，用于区分重发与键冲突。
func requestHash(input agent_req.SendMessageRequest) string {
	modelID := strconv.FormatInt(input.ModelConfigID, 10)
	// 普通聊天保留旧请求摘要，规划、修订、确认分别绑定各自的动作和计划版本。
	if input.PlanMode || input.PlanRunID != nil {
		planID := ""
		if input.PlanRunID != nil {
			planID = strconv.FormatInt(*input.PlanRunID, 10)
		}
		modelID += fmt.Sprintf("\x00%t\x00%s\x00%t\x00%s", input.PlanMode, planID, input.DiscardPlan, input.ApprovalMode)
	}
	if input.ReasoningEffort != "" {
		modelID += "\x00r:" + input.ReasoningEffort
	}
	if len(input.Attachments) > 0 {
		rawAtts, _ := json.Marshal(input.Attachments)
		modelID += "\x00a:" + string(rawAtts)
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(modelID+"\x00"+input.Text)))
}

// isSameRequest 判断已有 Run 的请求摘要是否与当前发送命令一致。
func isSameRequest(record repository.AgentRun, hash string) bool {
	var request storedRunRequest
	return json.Unmarshal(record.Request, &request) == nil &&
		request.SchemaVersion == 1 &&
		request.RequestHash == hash
}
