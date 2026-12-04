package repository

import (
	"context"
	"encoding/json"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// AgentRunEvent 使用会话 ID 与提交序号作为联合主键，Payload 只保存公开事件数据。
type AgentRunEvent struct {
	SessionID int64 `gorm:"primaryKey;autoIncrement:false"`
	Seq       int64 `gorm:"primaryKey;autoIncrement:false"`
	RunID     int64
	Type      string
	Payload   json.RawMessage `gorm:"type:jsonb"`
	CreatedAt time.Time
}

func (AgentRunEvent) TableName() string { return "omw_agent_run_event" }

type AgentRunEventRepository struct{ *Store }

// Append 在已持锁会话事务中递增 last_event_seq 并写入一条公开事件。
func (r *AgentRunEventRepository) Append(
	ctx context.Context,
	sessionID,
	runID int64,
	eventType string,
	payload json.RawMessage,
	now time.Time,
) (AgentRunEvent, error) {
	var session AgentSession
	err := r.db.WithContext(ctx).Model(&session).Clauses(
		clause.Returning{
			Columns: []clause.Column{{
				Name: "last_event_seq",
			}},
		},
	).Where("id = ?", sessionID).
		Updates(map[string]any{
			"last_event_seq": gorm.Expr("last_event_seq + 1"),
			"updated_at":     now,
		}).Error
	if err != nil {
		return AgentRunEvent{}, err
	}

	event := AgentRunEvent{
		SessionID: sessionID,
		Seq:       session.LastEventSeq,
		RunID:     runID,
		Type:      eventType,
		Payload:   payload,
		CreatedAt: now,
	}
	if err := r.db.WithContext(ctx).Create(&event).Error; err != nil {
		return AgentRunEvent{}, err
	}
	return event, nil
}

// ListAfter 按 seq 升序读取指定游标之后的已提交事件（每次最多返回 limit 条）。
func (r *AgentRunEventRepository) ListAfter(
	ctx context.Context,
	sessionID, afterSeq int64,
	limit int,
) ([]AgentRunEvent, error) {
	var items []AgentRunEvent
	err := r.db.WithContext(ctx).
		Where("session_id = ? AND seq > ?", sessionID, afterSeq).
		Order("seq ASC").
		Limit(limit).
		Find(&items).Error
	return items, err
}

// ListRunThrough 分批读取指定 Run 已包含在快照水位内的事件。
func (r *AgentRunEventRepository) ListRunThrough(
	ctx context.Context,
	sessionID, runID, afterSeq, throughSeq int64,
	limit int,
) ([]AgentRunEvent, error) {
	var items []AgentRunEvent
	err := r.db.WithContext(ctx).
		Where("run_id = ? AND session_id = ? AND seq > ? AND seq <= ?", runID, sessionID, afterSeq, throughSeq).
		Order("seq ASC").
		Limit(limit).
		Find(&items).Error
	return items, agentStorageError(err)
}
