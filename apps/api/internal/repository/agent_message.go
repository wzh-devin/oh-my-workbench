package repository

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/shared/cursor"
	"gorm.io/gorm"
)

// AgentMessage 保存消息快照；Content 中的内部元数据不能直接作为公开响应。
type AgentMessage struct {
	ID         int64 `gorm:"primaryKey;autoIncrement:false"`
	SessionID  int64
	RunID      int64
	MessageSeq int64
	Role       string
	Status     string
	Content    json.RawMessage `gorm:"type:jsonb"`
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

func (AgentMessage) TableName() string { return "omw_agent_message" }

type AgentMessageRepository struct{ *Store }

func (r *AgentMessageRepository) Create(ctx context.Context, record AgentMessage) error {
	return agentStorageError(r.db.WithContext(ctx).Create(&record).Error)
}

type messageCursorPosition struct {
	Seq int64 `json:"seq,string"`
}

func (p messageCursorPosition) Valid() bool { return p.Seq > 0 }

func (r *AgentMessageRepository) ListPage(ctx context.Context, sessionID int64, limit int, token string) ([]AgentMessage, string, error) {
	return postgresCursorPage(ctx,
		r.db.Model(&AgentMessage{}).Where("session_id = ?", sessionID).Order("message_seq DESC"),
		cursor.Options{Limit: limit, Cursor: token, Scope: fmt.Sprintf("pg:agent.messages:%d:seq-desc", sessionID)},
		func(db *gorm.DB, p messageCursorPosition) *gorm.DB { return db.Where("message_seq < ?", p.Seq) },
		func(record AgentMessage) messageCursorPosition { return messageCursorPosition{Seq: record.MessageSeq} },
	)
}

// ListRecent 按消息序号倒序读取 afterSeq 之后、处于指定状态的最近 limit 条消息。
func (r *AgentMessageRepository) ListRecent(ctx context.Context, sessionID, afterSeq int64, statuses []string, limit int) ([]AgentMessage, error) {
	records := make([]AgentMessage, 0)
	err := r.db.WithContext(ctx).Where("session_id = ? AND message_seq > ? AND status IN ?", sessionID, afterSeq, statuses).
		Order("message_seq DESC").Limit(limit).Find(&records).Error
	return records, agentStorageError(err)
}

func (r *AgentMessageRepository) Get(ctx context.Context, id int64) (AgentMessage, error) {
	var record AgentMessage
	err := r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error
	return record, agentStorageError(err)
}

func (r *AgentMessageRepository) AssistantByRun(ctx context.Context, runID int64) (AgentMessage, error) {
	var record AgentMessage
	err := r.db.WithContext(ctx).Where("run_id = ? AND role = ?", runID, "assistant").Take(&record).Error
	return record, agentStorageError(err)
}

// AssistantsByRuns 读取旧执行记录关联的计划原文，用于还原历史步骤标题。
func (r *AgentMessageRepository) AssistantsByRuns(ctx context.Context, sessionID int64, runIDs []int64) ([]AgentMessage, error) {
	var messages []AgentMessage
	err := r.db.WithContext(ctx).Select("run_id", "content").
		Where("session_id = ? AND run_id IN ? AND role = ?", sessionID, runIDs, "assistant").
		Find(&messages).Error
	return messages, agentStorageError(err)
}

func (r *AgentMessageRepository) Finish(ctx context.Context, id int64, status string, content json.RawMessage, now time.Time) error {
	result := r.db.WithContext(ctx).Model(&AgentMessage{}).Where("id = ? AND status = ?", id, "pending").
		Updates(map[string]any{"status": status, "content": content, "updated_at": now})
	if result.Error != nil {
		return agentStorageError(result.Error)
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
