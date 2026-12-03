package chat

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	common_req "github.com/devin/oh-my-workbench/api/internal/domain/req/common"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	common_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/common"
	"github.com/devin/oh-my-workbench/api/internal/platform/sandbox"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/agent/mapping"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

const defaultSessionTitle = "新任务"

// WorkspaceStorageInitializer 窄接口：在绑定工作区执行 Run 前幂等确保物理目录已就绪。
type WorkspaceStorageInitializer interface {
	InitWorkspace(ctx context.Context, rootKey string) error
}

// WorkspaceRuntimeConfig 描述聊天 Run 绑定工作区时所需的文件面地址与按需沙箱调度器。
type WorkspaceRuntimeConfig struct {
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
	repository       *repository.Store
	models           ModelResolver
	executor         *runExecutor
	workspaceRuntime WorkspaceRuntimeConfig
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
}

// NewService 创建会话服务；模型解析器与 Runtime 通过窄接口显式注入。
func NewService(repos *repository.Store, models ModelResolver, runtime agent_dto.RunRuntime) *Service {
	hub := newEventHub()
	return &Service{
		repository: repos,
		models:     models,
		executor:   &runExecutor{repository: repos, runtime: runtime, hub: hub, approvals: newApprovalHub()},
	}
}

// WithWorkspaceRuntime 为聊天服务注入工作区文件面与按需沙箱提供方。
func (s *Service) WithWorkspaceRuntime(cfg WorkspaceRuntimeConfig) *Service {
	s.workspaceRuntime = cfg
	return s
}

// SaveSession 幂等创建空会话；指定 WorkspaceID 时先校验工作区存在并持久化绑定。
func (s *Service) SaveSession(ctx context.Context, input agent_req.SaveSessionRequest) (agent_resp.SessionResponse, error) {
	if input.WorkspaceID != nil {
		ws, err := s.repository.AgentWorkspace.Get(ctx, *input.WorkspaceID)
		if err != nil || ws.ArchivedAt != nil {
			return agent_resp.SessionResponse{}, agent_domain.ErrSessionInvalid
		}
	}
	draft := mapping.SessionRecord(input)
	draft.WorkspaceID = input.WorkspaceID
	record, err := s.repository.AgentSession.CreateOrGet(ctx, draft)
	if err != nil {
		return agent_resp.SessionResponse{}, err
	}
	resp := mapping.Session(record)
	resp.WorkspaceID = record.WorkspaceID
	return resp, nil
}

// ListSessions 按归档状态与更新时间倒序游标分页查询当前工作区会话。
func (s *Service) ListSessions(ctx context.Context, input agent_req.ListSessionsRequest) (common_resp.CursorPageResponse[agent_resp.SessionResponse], error) {
	records, next, err := s.repository.AgentSession.ListByArchived(ctx, input.Limit, input.Cursor, input.Archived)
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

// GetSession 读取会话快照、最近一页消息与当前活动 Run，并顺带收敛超时遗留 Run。
func (s *Service) GetSession(ctx context.Context, input agent_req.SessionDetailRequest) (agent_resp.SessionDetailResponse, error) {
	record, err := s.repository.AgentSession.Get(ctx, input.ID)
	if errors.Is(err, agent_domain.ErrNotFound) {
		return agent_resp.SessionDetailResponse{}, agent_domain.ErrSessionNotFound
	}
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	if err := s.executor.recoverStaleRun(ctx, input.ID); err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	items, next, err := s.repository.AgentMessage.ListPage(ctx, input.ID, input.Limit, input.Cursor)
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	slices.Reverse(items)
	messages, err := mapping.Messages(items)
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	active, err := s.repository.AgentRun.GetActiveBySession(ctx, input.ID)
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	return agent_resp.SessionDetailResponse{
		Session:     mapping.Session(record),
		Messages:    common_resp.CursorPageResponse[agent_resp.MessageResponse]{Items: messages, NextCursor: next},
		ActiveRun:   mapping.ActiveRun(active),
		SnapshotSeq: record.LastMessageSeq,
		EventSeq:    record.LastEventSeq,
	}, nil
}

// SendMessage 落库用户消息与待执行 Run，驱动 Runtime 完成生成后返回最新会话快照。
func (s *Service) SendMessage(ctx context.Context, sessionID int64, input agent_req.SendMessageRequest) (agent_resp.SessionDetailResponse, error) {
	if err := s.executor.recoverStaleRun(ctx, sessionID); err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	model, err := s.models.ResolveChatModel(ctx, input.ModelConfigID)
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}

	runID, assistantID, runtimeInput, duplicated, err := s.prepareRun(ctx, sessionID, input, model)
	if err != nil {
		return agent_resp.SessionDetailResponse{}, err
	}
	if !duplicated {
		// 绑定工作区时先幂等确保文件面根目录存在，避免存储目录迁移或重建后 list_files 等工具返回 404。
		if runtimeInput.Workspace != nil && s.workspaceRuntime.Storage != nil {
			initCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			_ = s.workspaceRuntime.Storage.InitWorkspace(initCtx, runtimeInput.Workspace.RootKey)
			cancel()
		}
		go s.executor.execute(ctx, sessionID, runID, assistantID, runtimeInput)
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
	return s.executor.runtime.CancelRun(ctx, strconv.FormatInt(runID, 10))
}

// ResolveApproval 提交用户对挂起高危工具的审批决议，唤醒正在等待的双向 gRPC 流。
func (s *Service) ResolveApproval(sessionID, runID int64, approvalID string, approved bool, reason string) error {
	return s.executor.approvals.Resolve(sessionID, runID, approvalID, ApprovalDecision{
		Approved: approved,
		Reason:   strings.TrimSpace(reason),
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

// prepareRun 在单次短事务中完成会话加锁、幂等去重、并发互斥、消息/Run 落库及上下文构造。
func (s *Service) prepareRun(
	ctx context.Context,
	sessionID int64,
	input agent_req.SendMessageRequest,
	model agent_dto.ModelSnapshot,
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

		contextMessages, err := loadContextMessages(ctx, tx, sessionID)
		if err != nil {
			return err
		}

		userID := idgen.Next()
		runID, assistantID = idgen.Next(), idgen.Next()
		now := time.Now().UTC()

		userContent, err := mapping.TextContent(input.Text)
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
			if title := deriveTitle(input.Text); title != "" {
				session.Title = title
			}
		}
		session.UpdatedAt = now
		if err := tx.AgentSession.SaveMessageWatermark(ctx, session); err != nil {
			return err
		}

		contextMessages = append(contextMessages, agent_dto.ContextMessage{
			ID:    strconv.FormatInt(userID, 10),
			Role:  agent_domain.MessageRoleUser,
			Parts: []agent_dto.ContextPart{{Type: agent_domain.PartTypeText, Text: input.Text}},
		})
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
				if s.workspaceRuntime.Sandbox != nil {
					provider := s.workspaceRuntime.Sandbox
					acquireSandbox = func(acqCtx context.Context, workspaceID, rootKey string) (string, string, error) {
						ep, acqErr := provider.Acquire(acqCtx, sandbox.AcquireOptions{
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
		requestApproval := func(appCtx context.Context, approvalID, toolCallID, toolName, argsJSON string) (bool, string, error) {
			if err := s.executor.appendEvent(appCtx, sessionID, targetRunID, agent_domain.SSEEventToolApprovalRequired, storedEventPayload{
				MessageID:  assistantIDStr,
				ApprovalID: approvalID,
				ToolCallID: toolCallID,
				ToolName:   toolName,
				ArgsJSON:   argsJSON,
			}); err != nil {
				return false, "发送审批通知失败", err
			}
			decision, waitErr := s.executor.approvals.Wait(appCtx, approvalID, sessionID, targetRunID)
			return decision.Approved, decision.Reason, waitErr
		}

		runtimeInput = agent_dto.RunInput{
			RunID:              strconv.FormatInt(runID, 10),
			SessionID:          strconv.FormatInt(sessionID, 10),
			UserMessageID:      strconv.FormatInt(userID, 10),
			AssistantMessageID: assistantIDStr,
			Model:              model,
			Context:            contextMessages,
			PromptVersion:      "chat-v1",
			Deadline:           now.Add(chatRunTimeout),
			ApprovalMode:       input.ApprovalMode,
			Workspace:          workspaceBinding,
			AcquireSandbox:     acquireSandbox,
			RequestApproval:    requestApproval,
		}
		return nil
	})
	return runID, assistantID, runtimeInput, duplicated, err
}

// loadContextMessages 按时间正序加载会话历史消息并转换为 Runtime 上下文片段。
func loadContextMessages(ctx context.Context, tx *repository.Store, sessionID int64) ([]agent_dto.ContextMessage, error) {
	recent, err := tx.AgentMessage.ListRecent(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	slices.Reverse(recent)
	result := make([]agent_dto.ContextMessage, 0, len(recent)+1)
	for _, record := range recent {
		parts, err := mapping.ContextParts(record.Content)
		if err != nil {
			return nil, err
		}
		result = append(result, agent_dto.ContextMessage{
			ID:    strconv.FormatInt(record.ID, 10),
			Role:  record.Role,
			Parts: parts,
		})
	}
	return result, nil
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
