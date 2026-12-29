package chat

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	common_req "github.com/devin/oh-my-workbench/api/internal/domain/req/common"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	common_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/common"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/sandbox"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/agent/mapping"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
)

const defaultSessionTitle = "新任务"

// WorkspaceStorageInitializer initializes the workspace and reads verified conversation attachments.
type WorkspaceStorageInitializer interface {
	InitWorkspace(ctx context.Context, rootKey string) error
	ReadFileBytes(ctx context.Context, rootKey, relPath string) ([]byte, string, error)
}

// WorkspaceRuntimeConfig 描述聊天 Run 绑定工作区时所需的文件面地址与按需沙箱调度器。
type WorkspaceRuntimeConfig struct {
	Inventory      func(int64) appaction.Action
	StorageBaseURL string
	StorageToken   string
	Storage        WorkspaceStorageInitializer
	Sandbox        sandbox.Provider
}

// ModelResolver 隔离模型配置服务，只暴露聊天所需的查询与可用模型解析能力。
type ModelResolver interface {
	ListModels(ctx context.Context, providerID *int64) ([]agent_resp.ModelResponse, error)
	ResolveChatModel(ctx context.Context, modelID int64) (agent_dto.ModelSnapshot, error)
}

// Service 编排会话 CRUD、消息发送与执行取消。
type Service struct {
	PublishedApps    func() []appaction.App
	InspectApps      func(map[string]int64, string) appaction.Action
	CreateApp        func(string) appaction.Action
	PublishApp       func(string, map[string]int64, func(context.Context, *repository.Store, string, int64) error) appaction.Action
	ManageApps       func(map[string]int64) appaction.Action
	AppSummaries     func(context.Context) (subapp_resp.AppListResponse, error)
	apps             []appaction.App
	repository       *repository.Store
	models           ModelResolver
	executor         *runExecutor
	workspaceRuntime WorkspaceRuntimeConfig
	extensions       Extensions
}

// Extensions resolves installed skills and MCP connections as apps. Built-in apps never come from it, and its IDs
// never overlap theirs, so one disclosure, approval and execution path serves both.
type Extensions interface {
	ExtensionName(ctx context.Context, id string) (string, error)
	Extensions(ctx context.Context) ([]appaction.Skill, []appaction.MCPServer, error)
}

// StreamEvent 对外推送的标准 SSE 事件信封（字段与前端 chat-api.ts 对齐）。
type StreamEvent struct {
	SchemaVersion int             `json:"schemaVersion"`
	SessionID     string          `json:"sessionId"`
	RunID         string          `json:"runId"`
	MessageID     string          `json:"messageId,omitempty"`
	Seq           string          `json:"seq"`
	Type          string          `json:"type"`
	Data          StreamEventData `json:"data"`
}

type StreamEventData struct {
	Text         string `json:"text,omitempty"`
	FinishReason string `json:"finishReason,omitempty"`
	ErrorCode    string `json:"errorCode,omitempty"`
	DurationMs   int64  `json:"durationMs,omitempty"`
	ApprovalID   string `json:"approvalId,omitempty"`
	ToolCallID   string `json:"toolCallId,omitempty"`
	ToolName     string `json:"toolName,omitempty"`
	ArgsJSON     string `json:"argsJson,omitempty"`
	Chunk        string `json:"chunk,omitempty"`
	Output       string `json:"output,omitempty"`
	IsError      bool   `json:"isError,omitempty"`
	PlanReady    bool   `json:"planReady,omitempty"`
	PlanStep     int    `json:"step,omitempty"`
	StepStatus   string `json:"stepStatus,omitempty"`
	// Usage 只在终态事件中出现，是本次 Run 的用量。
	Usage *agent_resp.UsageResponse `json:"usage,omitempty"`
}

// NewService 创建会话服务；模型解析器与 Runtime 通过窄接口显式注入。
func NewService(repos *repository.Store, models ModelResolver, runtime agent_dto.RunRuntime) *Service {
	return &Service{
		repository: repos,
		models:     models,
		executor:   newRunExecutor(repos, runtime),
	}
}

// WithRunConcurrency 设置本进程同时执行的 Run 上限；须在开始接收请求前调用，超出的 Run 保持 pending 排队。
// WithExtensions enables user-installed toolsets in chat.
func (s *Service) WithExtensions(extensions Extensions) *Service {
	s.extensions = extensions
	return s
}

func (s *Service) WithRunConcurrency(limit int) *Service {
	s.executor.limit = limit
	return s
}

// RecoverRuns 将上一进程遗留的活动 Run 收敛为 interrupted；须在开始接收请求前调用。
func (s *Service) RecoverRuns(ctx context.Context) error {
	return s.executor.recoverRuns(ctx)
}

// Run 阻塞到 ctx 结束，随后停止调度并等待执行中的 Run 写回终态。
func (s *Service) Run(ctx context.Context) {
	s.executor.run(ctx)
}

// WithWorkspaceRuntime 为聊天服务注入工作区文件面与按需沙箱提供方。
func (s *Service) WithWorkspaceRuntime(cfg WorkspaceRuntimeConfig) *Service {
	s.workspaceRuntime = cfg
	return s
}

// SaveSession 幂等创建会话，始终绑定到所选的活跃工作区或当前默认工作区。
func (s *Service) SaveSession(ctx context.Context, input agent_req.SaveSessionRequest) (agent_resp.SessionResponse, error) {
	var record repository.AgentSession
	err := s.repository.AgentSession.Write(ctx, func(tx *repository.Store) error {
		var err error
		record, err = tx.AgentSession.GetByRequestID(ctx, input.ClientRequestID)
		if !errors.Is(err, agent_domain.ErrNotFound) {
			return err
		}
		ws, err := tx.AgentWorkspace.LockForSession(ctx, input.WorkspaceID)
		if errors.Is(err, agent_domain.ErrNotFound) {
			if input.WorkspaceID != nil {
				return agent_domain.ErrSessionInvalid
			}
			return agent_domain.ErrSessionWorkspaceRequired
		}
		if err != nil {
			return err
		}
		draft := mapping.SessionRecord(input)
		draft.WorkspaceID = &ws.ID
		record, err = tx.AgentSession.CreateOrGet(ctx, draft)
		return err
	})
	if err != nil {
		return agent_resp.SessionResponse{}, err
	}
	return mapping.Session(record), nil
}

// ListSessions pages active or archived conversations and can search their titles across workspaces.
func (s *Service) ListSessions(ctx context.Context, input agent_req.ListSessionsRequest) (common_resp.CursorPageResponse[agent_resp.SessionResponse], error) {
	records, next, err := s.repository.AgentSession.Search(ctx, input.Limit, input.Cursor, input.Archived, strings.TrimSpace(input.Search))
	if err != nil {
		return common_resp.CursorPageResponse[agent_resp.SessionResponse]{}, err
	}
	return common_resp.CursorPageResponse[agent_resp.SessionResponse]{
		Items:      mapping.Sessions(records),
		NextCursor: next,
	}, nil
}

// ArchiveSession 将活跃会话移入归档桶；若会话正在生成则拒绝操作。
func (s *Service) ArchiveSession(ctx context.Context, sessionID int64) (agent_resp.SessionResponse, error) {
	var updated repository.AgentSession
	err := s.repository.AgentSession.Write(ctx, func(tx *repository.Store) error {
		record, err := tx.AgentSession.Lock(ctx, sessionID)
		if errors.Is(err, agent_domain.ErrNotFound) {
			return agent_domain.ErrSessionNotFound
		}
		if err != nil {
			return err
		}
		active, err := tx.AgentRun.GetActiveBySession(ctx, sessionID)
		if err != nil {
			return err
		}
		if active != nil {
			return agent_domain.ErrSessionBusy
		}
		now := time.Now().UTC()
		if record.ArchivedAt == nil {
			if err := tx.AgentSession.SetArchived(ctx, sessionID, &now, now); err != nil {
				return err
			}
			record.ArchivedAt = &now
			record.UpdatedAt = now
		}
		updated = record
		return nil
	})
	if err != nil {
		return agent_resp.SessionResponse{}, err
	}
	return mapping.Session(updated), nil
}

// RestoreSession 将归档桶中的会话恢复回活跃列表。
func (s *Service) RestoreSession(ctx context.Context, sessionID int64) (agent_resp.SessionResponse, error) {
	var updated repository.AgentSession
	err := s.repository.AgentSession.Write(ctx, func(tx *repository.Store) error {
		record, err := tx.AgentSession.Lock(ctx, sessionID)
		if errors.Is(err, agent_domain.ErrNotFound) {
			return agent_domain.ErrSessionNotFound
		}
		if err != nil {
			return err
		}
		now := time.Now().UTC()
		if record.ArchivedAt != nil {
			if err := tx.AgentSession.SetArchived(ctx, sessionID, nil, now); err != nil {
				return err
			}
			record.ArchivedAt = nil
			record.UpdatedAt = now
		}
		updated = record
		return nil
	})
	if err != nil {
		return agent_resp.SessionResponse{}, err
	}
	return mapping.Session(updated), nil
}

// DeleteSession 永久删除已归档的会话及其关联消息、执行与事件；未归档会话禁止直接永久删除。
func (s *Service) DeleteSession(ctx context.Context, sessionID int64) error {
	return s.repository.AgentSession.Write(ctx, func(tx *repository.Store) error {
		record, err := tx.AgentSession.Lock(ctx, sessionID)
		if errors.Is(err, agent_domain.ErrNotFound) {
			return agent_domain.ErrSessionNotFound
		}
		if err != nil {
			return err
		}
		if record.ArchivedAt == nil {
			return agent_domain.ErrSessionNotArchived
		}
		active, err := tx.AgentRun.GetActiveBySession(ctx, sessionID)
		if err != nil {
			return err
		}
		if active != nil {
			return agent_domain.ErrSessionBusy
		}
		return tx.AgentSession.DeletePermanently(ctx, sessionID)
	})
}

// ListChatModels 返回已通过可用性验证（ready）的聊天候选模型列表。
func (s *Service) ListChatModels(ctx context.Context) ([]agent_resp.ModelResponse, error) {
	models, err := s.models.ListModels(ctx, nil)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(models, func(model agent_resp.ModelResponse) bool {
		return model.Status != agent_domain.ModelStatusReady
	}), nil
}

// UsageSummary 汇总全部会话的 token 消耗，并按执行模型拆分；名称取当前模型配置。
func (s *Service) UsageSummary(ctx context.Context) (agent_resp.UsageSummaryResponse, error) {
	rows, err := s.repository.AgentRun.UsageByModel(ctx)
	if err != nil {
		return agent_resp.UsageSummaryResponse{}, err
	}
	models, err := s.models.ListModels(ctx, nil)
	if err != nil {
		return agent_resp.UsageSummaryResponse{}, err
	}
	names := make(map[string]string, len(models))
	for _, model := range models {
		names[strconv.FormatInt(model.ID, 10)] = model.Name
	}
	summary := agent_resp.UsageSummaryResponse{Models: make([]agent_resp.ModelUsageResponse, 0, len(rows))}
	for _, row := range rows {
		usage := agent_resp.SessionUsageResponse(row.RunUsageTotals)
		name := names[row.ModelConfigID]
		if name == "" {
			name = row.ModelID
		}
		summary.Models = append(summary.Models, agent_resp.ModelUsageResponse{
			ModelConfigID: row.ModelConfigID, ModelID: row.ModelID, Name: name, SessionUsageResponse: usage,
		})
		summary.Total.InputTokens += usage.InputTokens
		summary.Total.OutputTokens += usage.OutputTokens
		summary.Total.CacheReadTokens += usage.CacheReadTokens
		summary.Total.CacheWriteTokens += usage.CacheWriteTokens
		summary.Total.ModelCalls += usage.ModelCalls
	}
	total := func(u agent_resp.SessionUsageResponse) int64 {
		return u.InputTokens + u.OutputTokens + u.CacheReadTokens + u.CacheWriteTokens
	}
	slices.SortFunc(summary.Models, func(a, b agent_resp.ModelUsageResponse) int {
		return cmp.Compare(total(b.SessionUsageResponse), total(a.SessionUsageResponse))
	})
	return summary, nil
}

// GetSession 读取会话快照、最近一页消息与当前活动 Run，并顺带收敛超时遗留 Run。
func (s *Service) GetSession(ctx context.Context, input agent_req.SessionDetailRequest) (agent_resp.SessionDetailResponse, error) {
	if err := s.executor.recoverStaleRun(ctx, input.ID); err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	var detail agent_resp.SessionDetailResponse
	err := s.repository.AgentSession.ReadSnapshot(ctx, func(tx *repository.Store) error {
		var err error
		detail, err = readSessionSnapshot(ctx, tx, input)
		return err
	})
	return detail, err
}

// SendMessage 解析应用引用，落库消息与 Run 后交由调度器执行。
func (s *Service) SendMessage(ctx context.Context, sessionID int64, input agent_req.SendMessageRequest) (agent_resp.SessionDetailResponse, error) {
	if strings.TrimSpace(input.Text) == "" && len(input.Attachments) == 0 {
		return agent_resp.SessionDetailResponse{}, agent_domain.ErrSessionInvalid
	}
	if input.DiscardPlan && (input.PlanMode || input.PlanRunID == nil) {
		return agent_resp.SessionDetailResponse{}, agent_domain.ErrSessionInvalid
	}
	installations := make(map[string]int64)
	if err := s.resolveApps(ctx, input.Attachments, installations); err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	if err := s.executor.recoverStaleRun(ctx, sessionID); err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	model, err := s.models.ResolveChatModel(ctx, input.ModelConfigID)
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	if input.ReasoningEffort != "" {
		model.Config = applyReasoningEffort(model.Config, input.ReasoningEffort)
	}

	runID, assistantID, runtimeInput, duplicated, err := s.prepareRun(ctx, sessionID, input, model, installations)
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	if !duplicated {
		// 绑定工作区时先幂等确保文件面根目录存在，避免存储目录迁移或重建后 工作区工具返回 404。
		if !runtimeInput.PlanMode && runtimeInput.Workspace != nil && s.workspaceRuntime.Storage != nil {
			initCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			_ = s.workspaceRuntime.Storage.InitWorkspace(initCtx, runtimeInput.Workspace.RootKey)
			cancel()
		}
		s.executor.submit(runJob{sessionID: sessionID, runID: runID, assistantID: assistantID, input: runtimeInput})
	}
	return s.latestSession(ctx, sessionID)
}

// CancelRun 请求停止指定会话中处于活动状态的 Run。
func (s *Service) CancelRun(ctx context.Context, sessionID, runID int64) (bool, error) {
	record, err := s.repository.AgentRun.Get(ctx, runID)
	if errors.Is(err, agent_domain.ErrNotFound) || (err == nil && record.SessionID != sessionID) {
		return false, agent_domain.ErrSessionNotFound
	}
	if err != nil {
		return false, err
	}
	if !agent_domain.IsRunActive(record.Status) {
		return false, nil
	}
	if handled, err := s.executor.requestCancel(ctx, sessionID, runID); handled || err != nil {
		return handled, err
	}
	accepted, err := s.executor.runtime.CancelRun(ctx, strconv.FormatInt(runID, 10))
	if err == nil && !accepted && s.executor.cancelRequested(runID) {
		// Runtime 尚未注册该 Run，停止意图已登记，将在 started 事件时补发。
		accepted = true
	}
	return accepted, err
}

// ResolveApproval 提交用户对挂起高危工具的审批决议，唤醒正在等待的双向 gRPC 流。
func (s *Service) ResolveApproval(ctx context.Context, sessionID, runID int64, approvalID string, approved bool, reason string) error {
	return s.executor.approvals.Resolve(sessionID, runID, approvalID, ApprovalDecision{
		Approved: approved,
		Reason:   strings.TrimSpace(reason),
	}, func() error {
		return s.executor.appendEvent(ctx, sessionID, runID, agent_domain.SSEEventToolApprovalResolved, storedEventPayload{
			ApprovalID: approvalID,
		})
	})
}

// ListEventsAfter 查询指定游标之后的公开事件并转换为标准 SSE 信封。
func (s *Service) ListEventsAfter(ctx context.Context, sessionID, afterSeq int64) ([]StreamEvent, error) {
	records, err := s.repository.AgentRunEvent.ListAfter(ctx, sessionID, afterSeq, 100)
	if err != nil {
		return nil, err
	}
	result := make([]StreamEvent, 0, len(records))
	for _, item := range records {
		var payload storedEventPayload
		_ = json.Unmarshal(item.Payload, &payload)
		result = append(result, StreamEvent{
			SchemaVersion: 1,
			SessionID:     strconv.FormatInt(item.SessionID, 10),
			RunID:         strconv.FormatInt(item.RunID, 10),
			MessageID:     payload.MessageID,
			Seq:           strconv.FormatInt(item.Seq, 10),
			Type:          item.Type,
			Data: StreamEventData{
				Text:         payload.Text,
				FinishReason: payload.FinishReason,
				ErrorCode:    payload.ErrorCode,
				DurationMs:   payload.DurationMs,
				ApprovalID:   payload.ApprovalID,
				ToolCallID:   payload.ToolCallID,
				ToolName:     payload.ToolName,
				ArgsJSON:     payload.ArgsJSON,
				Chunk:        payload.Chunk,
				Output:       payload.Output,
				IsError:      payload.IsError,
				PlanReady:    payload.PlanReady,
				PlanStep:     payload.PlanStep,
				StepStatus:   payload.StepStatus,
				Usage:        payload.Usage,
			},
		})
	}
	return result, nil
}

// SubscribeEvents 校验会话存在后，订阅该会话的实时事件唤醒通道。
func (s *Service) SubscribeEvents(ctx context.Context, sessionID int64) (<-chan struct{}, func(), error) {
	if _, err := s.repository.AgentSession.Get(ctx, sessionID); errors.Is(err, agent_domain.ErrNotFound) {
		return nil, nil, agent_domain.ErrSessionNotFound
	} else if err != nil {
		return nil, nil, err
	}
	ch, unsubscribe := s.executor.hub.Subscribe(sessionID)
	return ch, unsubscribe, nil
}

// prepareRun commits the message and its app scope before reading the current platform status.
func (s *Service) prepareRun(
	ctx context.Context,
	sessionID int64,
	input agent_req.SendMessageRequest,
	model agent_dto.ModelSnapshot,
	installations map[string]int64,
) (runID, assistantID int64, runtimeInput agent_dto.RunInput, duplicated bool, err error) {
	hash := requestHash(input)
	err = s.repository.AgentSession.Write(ctx, func(tx *repository.Store) error {
		session, err := tx.AgentSession.Lock(ctx, sessionID)
		if errors.Is(err, agent_domain.ErrNotFound) {
			return agent_domain.ErrSessionNotFound
		}
		if err != nil {
			return err
		}

		// 幂等检查：相同请求键直接返回已有结果，摘要不同则返回冲突。
		if previous, dupErr := tx.AgentRun.ByRequest(ctx, sessionID, input.ClientRequestID); dupErr == nil {
			if !isSameRequest(previous, hash) {
				return agent_domain.ErrSessionConflict
			}
			duplicated = true
			return nil
		} else if !errors.Is(dupErr, agent_domain.ErrNotFound) {
			return dupErr
		}

		busy, err := tx.AgentRun.ActiveBySession(ctx, sessionID)
		if err != nil {
			return err
		}
		if busy {
			return agent_domain.ErrSessionBusy
		}
		if !input.PlanMode && input.PlanRunID == nil {
			latest, err := tx.AgentRun.Latest(ctx, sessionID)
			if err != nil && !errors.Is(err, agent_domain.ErrNotFound) {
				return err
			}
			ready, err := isReadyPlan(latest)
			if err != nil {
				return err
			}
			if ready {
				return agent_domain.ErrPlanDecisionRequired
			}
		}

		sessionConfig, err := jsonconfig.Parse(session.Config)
		if err != nil {
			return err
		}
		checkpoint, err := sessionCheckpoint(sessionConfig)
		if err != nil {
			return err
		}
		var contextTokens int64
		if latest, err := tx.AgentRun.Latest(ctx, sessionID); err == nil {
			if contextTokens, err = lastContextTokens(latest, model.ModelConfigID); err != nil {
				return err
			}
		} else if !errors.Is(err, agent_domain.ErrNotFound) {
			return err
		}
		contextMessages, truncated, err := loadContextMessages(ctx, tx, sessionID, checkpoint.SummarySeq)
		if err != nil {
			return err
		}
		runtimeText := input.Text
		var planSteps []string
		if input.PlanRunID != nil {
			planMessage, planText, err := planForAction(ctx, tx, session, *input.PlanRunID)
			if err != nil {
				return err
			}
			planMessageID := strconv.FormatInt(planMessage.ID, 10)
			if n := len(contextMessages); n > 0 && contextMessages[n-1].ID == planMessageID {
				contextMessages = contextMessages[:n-1]
			}
			switch {
			case input.DiscardPlan:
				// 返回普通聊天后，未确认计划不参与下一轮执行。
			case input.PlanMode:
				runtimeText = "Revise the plan below according to the user's feedback and return the complete updated plan.\n\nRevision feedback\n" + input.Text + "\n\nPlan to revise\n" + planText
			default:
				planSteps = planStepsFromMarkdown(planText)
				runtimeText = "The user has approved the plan below. Execute its steps and verify the results. Explain any work outside the approved scope to the user before proceeding.\n\nApproved plan\n" + planText
			}
		}

		userID := idgen.Next()
		runID, assistantID = idgen.Next(), idgen.Next()
		now := time.Now().UTC()

		userContent, err := mapping.UserContent(input.Text, input.Attachments)
		if err != nil {
			return err
		}
		reqPayload, err := json.Marshal(storedRunRequest{
			SchemaVersion:          1,
			RequestHash:            hash,
			ModelConfigID:          model.ModelConfigID,
			ModelID:                model.ModelID,
			ModelConfigRevision:    model.ConfigRevision,
			ProviderConfigRevision: model.Provider.ConfigRevision,
			ContextLastMessageSeq:  session.LastMessageSeq,
			PlanMode:               input.PlanMode,
			PlanRunID:              input.PlanRunID,
			DiscardPlan:            input.DiscardPlan,
			PlanSteps:              planSteps,
		})
		if err != nil {
			return err
		}

		run := repository.AgentRun{
			ID:              runID,
			SessionID:       sessionID,
			InputMessageID:  userID,
			ClientRequestID: input.ClientRequestID,
			Status:          agent_domain.RunStatusPending,
			Request:         reqPayload,
			Result:          json.RawMessage(`{"schemaVersion":1,"lastRuntimeSeq":0}`),
			CreatedAt:       now,
			UpdatedAt:       now,
		}
		if err := tx.AgentRun.Create(ctx, run); err != nil {
			return err
		}

		userMsg := repository.AgentMessage{
			ID:         userID,
			SessionID:  sessionID,
			RunID:      runID,
			MessageSeq: session.LastMessageSeq + 1,
			Role:       agent_domain.MessageRoleUser,
			Status:     agent_domain.MessageStatusCompleted,
			Content:    userContent,
			CreatedAt:  now,
			UpdatedAt:  now,
		}
		if err := tx.AgentMessage.Create(ctx, userMsg); err != nil {
			return err
		}

		assistantMsg := repository.AgentMessage{
			ID:         assistantID,
			SessionID:  sessionID,
			RunID:      runID,
			MessageSeq: session.LastMessageSeq + 2,
			Role:       agent_domain.MessageRoleAssistant,
			Status:     agent_domain.MessageStatusPending,
			Content:    json.RawMessage(`{"schemaVersion":1,"parts":[]}`),
			CreatedAt:  now,
			UpdatedAt:  now,
		}
		if err := tx.AgentMessage.Create(ctx, assistantMsg); err != nil {
			return err
		}

		session.LastMessageSeq += 2
		if session.Title == defaultSessionTitle {
			titleSource := input.Text
			if strings.TrimSpace(titleSource) == "" && len(input.Attachments) > 0 {
				titleSource = input.Attachments[0].Name
			}
			if title := deriveTitle(titleSource); title != "" {
				session.Title = title
			}
		}
		session.UpdatedAt = now
		userContextParts, err := mapping.ContextParts(userContent)
		if err != nil {
			return err
		}
		if runtimeText != input.Text {
			userContextParts = append(
				[]agent_dto.ContextPart{{Type: agent_domain.PartTypeText, Text: runtimeText}},
				userContextParts...,
			)
		}
		contextMessages = append(contextMessages, agent_dto.ContextMessage{
			ID:    strconv.FormatInt(userID, 10),
			Seq:   userMsg.MessageSeq,
			Role:  agent_domain.MessageRoleUser,
			Parts: userContextParts,
		})
		// Preserve the session scope before trimming history. A retried request never reaches this write.
		selected, err := rememberApps(&session, contextMessages, installations)
		if err != nil {
			return err
		}
		if err := tx.AgentSession.SaveMessageWatermark(ctx, session); err != nil {
			return err
		}
		var workspaceBinding *agent_dto.WorkspaceBinding
		var acquireSandbox func(ctx context.Context, workspaceID, rootKey string) (string, string, error)
		if session.WorkspaceID != nil &&
			s.workspaceRuntime.StorageBaseURL != "" &&
			s.workspaceRuntime.StorageToken != "" {
			if ws, wsErr := tx.AgentWorkspace.Get(ctx, *session.WorkspaceID); wsErr == nil && ws.ArchivedAt == nil {
				workspaceBinding = &agent_dto.WorkspaceBinding{
					WorkspaceID:    strconv.FormatInt(ws.ID, 10),
					RootKey:        ws.RootKey,
					StorageBaseURL: s.workspaceRuntime.StorageBaseURL,
					StorageToken:   s.workspaceRuntime.StorageToken,
				}
				if s.workspaceRuntime.Inventory != nil {
					inventory := s.workspaceRuntime.Inventory(ws.ID)
					workspaceBinding.Inventory = &inventory
				}
				if !input.PlanMode && s.workspaceRuntime.Sandbox != nil {
					environment, err := sandbox.WorkspaceEnvironment(ws.Config)
					if err != nil {
						return err
					}
					provider := s.workspaceRuntime.Sandbox
					acquireSandbox = func(acqCtx context.Context, workspaceID, rootKey string) (string, string, error) {
						ep, acqErr := provider.Acquire(acqCtx, sandbox.AcquireOptions{
							Environment: environment,
							WorkspaceID: workspaceID,
							RootKey:     rootKey,
						})
						if acqErr != nil {
							return "", "", acqErr
						}
						return ep.BaseURL, ep.Token, nil
					}
				}
			}
		}

		assistantIDStr := strconv.FormatInt(assistantID, 10)
		targetRunID := runID
		recorder := newTraceRecorder(s.repository, s.executor.traces, sessionID, targetRunID, input.Text)
		requestApproval := func(appCtx context.Context, approvalID, toolCallID, toolName, argsJSON string) (bool, string, error) {
			if input.PlanMode {
				const reason = "规划阶段仅允许只读工具"
				recorder.denyTool(toolCallID, agent_domain.TraceToolOutcomePlanModeDenied, reason)
				return false, reason, nil
			}
			approvalSpanID := "approval:" + approvalID
			approvalStart := time.Now().UTC().UnixMilli()
			recorder.Record(appCtx, agent_dto.TraceSpanEvent{
				SpanID:          approvalSpanID,
				ParentSpanID:    "tool:" + toolCallID,
				Phase:           agent_domain.TracePhaseStart,
				Lane:            agent_domain.TraceLaneTool,
				Kind:            agent_domain.TraceKindToolApproval,
				Name:            "审批: " + toolName,
				Status:          agent_domain.TraceStatusRunning,
				StartedAtUnixMs: approvalStart,
				Summary:         "等待用户确认执行 " + toolName,
				AttrsJSON:       mustJSON(map[string]any{"approvalId": approvalID, "toolCallId": toolCallID, "toolName": toolName}),
			})
			decision, waitErr := s.executor.approvals.Wait(appCtx, approvalID, sessionID, targetRunID, func() error {
				return s.executor.appendEvent(appCtx, sessionID, targetRunID, agent_domain.SSEEventToolApprovalRequired, storedEventPayload{
					MessageID:  assistantIDStr,
					ApprovalID: approvalID,
					ToolCallID: toolCallID,
					ToolName:   toolName,
					ArgsJSON:   argsJSON,
				})
			})
			// A rejection is a completed human decision, not a failure: the approval ends ok with a warning level.
			status := agent_domain.TraceStatusOK
			level := agent_domain.TraceLevelDefault
			decisionText := "approved"
			if waitErr != nil {
				status = agent_domain.TraceStatusCancelled
				decisionText = "cancelled"
			} else if !decision.Approved {
				level = agent_domain.TraceLevelWarning
				decisionText = "rejected"
				recorder.denyTool(toolCallID, agent_domain.TraceToolOutcomeRejected, "用户拒绝执行: "+decision.Reason)
			}
			waitMs := time.Now().UTC().UnixMilli() - approvalStart
			recorder.addApprovalWait(toolCallID, waitMs)
			recorder.Record(appCtx, agent_dto.TraceSpanEvent{
				SpanID:          approvalSpanID,
				ParentSpanID:    "tool:" + toolCallID,
				Phase:           agent_domain.TracePhaseEnd,
				Lane:            agent_domain.TraceLaneTool,
				Kind:            agent_domain.TraceKindToolApproval,
				Name:            "审批: " + toolName,
				Status:          status,
				StartedAtUnixMs: approvalStart,
				EndedAtUnixMs:   time.Now().UTC().UnixMilli(),
				Summary:         decisionText + ": " + decision.Reason,
				AttrsJSON: mustJSON(map[string]any{
					"approvalId": approvalID,
					"toolCallId": toolCallID,
					"toolName":   toolName,
					"decision":   decisionText,
					"reason":     decision.Reason,
					"level":      level,
					"waitMs":     waitMs,
				}),
			})
			return decision.Approved, decision.Reason, waitErr
		}

		runtimeInput = agent_dto.RunInput{
			RunID:              strconv.FormatInt(runID, 10),
			SessionID:          strconv.FormatInt(sessionID, 10),
			UserMessageID:      strconv.FormatInt(userID, 10),
			AssistantMessageID: assistantIDStr,
			Model:              model,
			Context:            contextMessages,
			Checkpoint:         checkpoint,
			LastContextTokens:  contextTokens,
			HistoryTruncated:   truncated,
			RecordTraceSpan:    recorder.Record,
			SaveCheckpoint:     s.saveCheckpoint(sessionID, userMsg.MessageSeq),
			PromptVersion:      "chat-v1",
			ApprovalMode:       input.ApprovalMode,
			PlanMode:           input.PlanMode,
			PlanSteps:          planSteps,
			Workspace:          workspaceBinding,
			AcquireSandbox:     acquireSandbox,
			RequestApproval:    requestApproval,
		}
		if trimmed := trimContextBytes(contextMessages, contextBudgetBytes); len(trimmed) < len(contextMessages) {
			runtimeInput.Context, runtimeInput.HistoryTruncated = trimmed, true
		}
		var skills []appaction.Skill
		var servers []appaction.MCPServer
		if s.extensions != nil {
			if skills, servers, err = s.extensions.Extensions(ctx); err != nil {
				return err
			}
		}
		s.bindAppTools(&runtimeInput, input, skills, servers, selected, installations, &session)
		return nil
	})
	// Monitoring uses its own DB connection and the gateway lock. Never hold the chat transaction while waiting.
	if err == nil && !duplicated && s.AppSummaries != nil && len(installations) > 0 {
		snapshot, statusErr := s.appStatusSnapshot(ctx, installations)
		if statusErr != nil {
			// The run is already committed. Report missing observations without blocking unrelated tools.
			slog.Warn("app monitoring unavailable", "runId", runID, "error", statusErr)
			snapshot = `{"unavailable":true}`
		}
		runtimeInput.AppStatusJSON = snapshot
	}
	return runID, assistantID, runtimeInput, duplicated, err
}

// 历史上下文的读取范围与传输上限，只是压缩检查点之外的安全兜底：Runtime 会在接近模型窗口前移动检查点，
// 正常会话不会触及。触及时会丢弃最早的消息并标记截断，由 Runtime 立即建立摘要检查点重新收敛。
// 字节上限给 8 MiB 的 gRPC 消息留出模型快照与协议开销。
const (
	contextHistoryLimit = 1000
	contextBudgetBytes  = 6 << 20
)

// contextMessageStatuses 是可以进入模型上下文的消息状态；未正常完成的助手消息保留已做的工作。
var contextMessageStatuses = []string{
	agent_domain.MessageStatusCompleted,
	agent_domain.MessageStatusFailed,
	agent_domain.MessageStatusCancelled,
	agent_domain.MessageStatusInterrupted,
}

// loadContextMessages 按时间正序加载摘要检查点之后的会话历史并转换为 Runtime 上下文片段；
// truncated 表示条数上限截掉了更早的消息。
// 未完成助手消息中的界面兜底提示不是模型输出，予以排除；排除后为空的消息整条跳过。
func loadContextMessages(ctx context.Context, tx *repository.Store, sessionID, afterSeq int64) ([]agent_dto.ContextMessage, bool, error) {
	recent, err := tx.AgentMessage.ListRecent(ctx, sessionID, afterSeq, contextMessageStatuses, contextHistoryLimit)
	if err != nil {
		return nil, false, err
	}
	slices.Reverse(recent)
	result := make([]agent_dto.ContextMessage, 0, len(recent)+1)
	for _, record := range recent {
		parts, err := mapping.ContextParts(record.Content)
		if err != nil {
			return nil, false, err
		}
		if record.Status != agent_domain.MessageStatusCompleted {
			parts = slices.DeleteFunc(parts, func(part agent_dto.ContextPart) bool {
				return part.Type == agent_domain.PartTypeText && isFallbackText(part.Text)
			})
		}
		if len(parts) == 0 {
			continue
		}
		result = append(result, agent_dto.ContextMessage{
			ID:     strconv.FormatInt(record.ID, 10),
			Seq:    record.MessageSeq,
			Role:   record.Role,
			Status: record.Status,
			Parts:  parts,
		})
	}
	return result, len(recent) == contextHistoryLimit, nil
}

// trimContextBytes 从最早的消息开始丢弃，使上下文总字节不超过 limit；最后一条当前输入始终保留。
func trimContextBytes(messages []agent_dto.ContextMessage, limit int) []agent_dto.ContextMessage {
	total := 0
	for i := len(messages) - 1; i >= 0; i-- {
		size := 0
		for _, part := range messages[i].Parts {
			size += len(part.Text) + len(part.ArgsJSON) + len(part.Output)
		}
		total += size
		if total > limit && i < len(messages)-1 {
			return messages[i+1:]
		}
	}
	return messages
}

// deriveTitle 从首条用户消息中截取默认会话标题（最多 32 个字符）。
func deriveTitle(text string) string {
	title := []rune(strings.TrimSpace(text))
	if len(title) > 32 {
		title = title[:32]
	}
	return string(title)
}

func (s *Service) latestSession(ctx context.Context, sessionID int64) (agent_resp.SessionDetailResponse, error) {
	return s.GetSession(ctx, agent_req.SessionDetailRequest{
		ID:                sessionID,
		CursorPageRequest: common_req.CursorPageRequest{Limit: 100},
	})
}
