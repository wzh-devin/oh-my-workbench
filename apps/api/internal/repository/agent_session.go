package repository

import (
	"context"
	"encoding/json"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/shared/cursor"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// AgentSession 是单用户工作区的会话，Config 保存模型选择等配置。
type AgentSession struct {
	ID              int64 `gorm:"primaryKey;autoIncrement:false"`
	CreateRequestID string
	Title           string
	Version         int
	LastMessageSeq  int64
	LastEventSeq    int64
	Config          json.RawMessage `gorm:"type:jsonb"`
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

func (AgentSession) TableName() string { return "omw_agent_session" }

// AgentSessionRepository 通过 Store 装配，会话存取与事务方法后续按业务入口补充。
type AgentSessionRepository struct{ *Store }

func (r *AgentSessionRepository) Write(ctx context.Context, fn func(*Store) error) error {
	return agentStorageError(r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(New(tx, r.rdb))
	}))
}

func (r *AgentSessionRepository) Get(ctx context.Context, id int64) (AgentSession, error) {
	var record AgentSession
	err := r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error
	return record, agentStorageError(err)
}

func (r *AgentSessionRepository) Lock(ctx context.Context, id int64) (AgentSession, error) {
	var record AgentSession
	err := r.db.WithContext(ctx).Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", id).Take(&record).Error
	return record, agentStorageError(err)
}

func (r *AgentSessionRepository) SaveMessageWatermark(ctx context.Context, record AgentSession) error {
	return agentStorageError(r.db.WithContext(ctx).Model(&AgentSession{}).Where("id = ?", record.ID).
		Updates(map[string]any{"last_message_seq": record.LastMessageSeq, "title": record.Title, "updated_at": record.UpdatedAt}).Error)
}

type sessionCursorPosition struct {
	UpdatedAt time.Time `json:"updatedAt"`
	ID        int64     `json:"id,string"`
}

// 初始化
func AgentSessionInit() AgentSession {
	now := time.Now().UTC()

	return AgentSession{
		ID:        idgen.Next(),
		Title:     "新任务",
		Version:   1,
		Config:    json.RawMessage(`{"schemaVersion":1}`),
		CreatedAt: now,
		UpdatedAt: now,
	}
}

// CreateOrGet 首次创建会话, 重复读取会话
func (r *AgentSessionRepository) CreateOrGet(
	ctx context.Context,
	record AgentSession,
) (AgentSession, error) {
	result := r.db.WithContext(ctx).Clauses(
		clause.OnConflict{
			Columns: []clause.Column{
				{
					Name: "create_request_id",
				},
			},
			DoNothing: true,
		},
	).Create(&record)
	if result.Error != nil {
		return AgentSession{}, result.Error
	}
	if result.RowsAffected == 1 {
		return record, nil
	}

	// 请求已经存在，读取之前的会话
	var existing AgentSession
	err := r.db.WithContext(ctx).Where(
		"create_request_id = ?",
		record.CreateRequestID,
	).Take(&existing).Error
	if err != nil {
		return AgentSession{}, err
	}

	return existing, nil
}

func (p sessionCursorPosition) Valid() bool {
	return !p.UpdatedAt.IsZero() && p.ID > 0
}

func (r *AgentSessionRepository) List(
	ctx context.Context,
	limit int,
	token string,
) ([]AgentSession, string, error) {
	query := r.db.Model(&AgentSession{}).Order(
		"updated_at DESC",
	).Order("id DESC")

	return postgresCursorPage(
		ctx,
		query,
		cursor.Options{
			Limit:  limit,
			Cursor: token,
			Scope:  "pg:agent.sessions:updated_at-desc:id-desc",
		},
		func(
			db *gorm.DB,
			position sessionCursorPosition,
		) *gorm.DB {
			return db.Where(
				"(updated_at, id) < (?, ?)",
				position.UpdatedAt,
				position.ID,
			)
		},
		func(record AgentSession) sessionCursorPosition {
			return sessionCursorPosition{
				UpdatedAt: record.UpdatedAt,
				ID:        record.ID,
			}
		},
	)
}
