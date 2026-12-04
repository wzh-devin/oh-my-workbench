package repository

import (
	"context"
	"encoding/json"
	"time"

	"gorm.io/gorm"
)

// AgentRun 只保留关联、幂等、状态和时间列，调用输入与结果分别存入 JSONB。
type AgentRun struct {
	ID              int64 `gorm:"primaryKey;autoIncrement:false"`
	SessionID       int64
	InputMessageID  int64
	ClientRequestID string
	Status          string
	Request         json.RawMessage `gorm:"type:jsonb"`
	Result          json.RawMessage `gorm:"type:jsonb"`
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

func (AgentRun) TableName() string { return "omw_agent_run" }

type AgentRunRepository struct{ *Store }

func (r *AgentRunRepository) Create(ctx context.Context, record AgentRun) error {
	return agentStorageError(r.db.WithContext(ctx).Create(&record).Error)
}

func (r *AgentRunRepository) Start(ctx context.Context, id int64, now time.Time) error {
	result := r.db.WithContext(ctx).Model(&AgentRun{}).Where("id = ? AND status = ?", id, "pending").
		Updates(map[string]any{"status": "running", "updated_at": now})
	if result.Error != nil {
		return agentStorageError(result.Error)
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func (r *AgentRunRepository) Get(ctx context.Context, id int64) (AgentRun, error) {
	var record AgentRun
	err := r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error
	return record, agentStorageError(err)
}

// Latest 读取会话最后创建的 Run，用于检测尚未确认的计划。
func (r *AgentRunRepository) Latest(ctx context.Context, sessionID int64) (AgentRun, error) {
	var record AgentRun
	err := r.db.WithContext(ctx).Where("session_id = ?", sessionID).
		Order("created_at DESC, id DESC").Take(&record).Error
	return record, agentStorageError(err)
}

// ForMessages 批量读取当前消息页关联的运行元数据。
func (r *AgentRunRepository) ForMessages(ctx context.Context, sessionID int64, runIDs []int64) ([]AgentRun, error) {
	var runs []AgentRun
	err := r.db.WithContext(ctx).Select("id", "status", "request", "result").
		Where("session_id = ? AND id IN ?", sessionID, runIDs).
		Find(&runs).Error
	return runs, agentStorageError(err)
}

func (r *AgentRunRepository) ByRequest(ctx context.Context, sessionID int64, requestID string) (AgentRun, error) {
	var record AgentRun
	err := r.db.WithContext(ctx).Where("session_id = ? AND client_request_id = ?", sessionID, requestID).Take(&record).Error
	return record, agentStorageError(err)
}

func (r *AgentRunRepository) ActiveBySession(ctx context.Context, sessionID int64) (bool, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&AgentRun{}).Where("session_id = ? AND status IN ?", sessionID, []string{"pending", "running", "cancelling"}).Limit(1).Count(&count).Error
	return count > 0, agentStorageError(err)
}

func (r *AgentRunRepository) GetActiveBySession(ctx context.Context, sessionID int64) (*AgentRun, error) {
	var record AgentRun
	result := r.db.WithContext(ctx).Where("session_id = ? AND status IN ?", sessionID,
		[]string{"pending", "running", "cancelling"}).Order("created_at DESC").Limit(1).Find(&record)
	if result.Error != nil {
		return nil, agentStorageError(result.Error)
	}
	if result.RowsAffected == 0 {
		return nil, nil
	}
	return &record, nil
}

func (r *AgentRunRepository) Finish(ctx context.Context, id int64, status string, result json.RawMessage, now time.Time) error {
	value := r.db.WithContext(ctx).Model(&AgentRun{}).Where("id = ? AND status IN ?", id, []string{"pending", "running", "cancelling"}).
		Updates(map[string]any{"status": status, "result": result, "updated_at": now})
	if value.Error != nil {
		return agentStorageError(value.Error)
	}
	if value.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
