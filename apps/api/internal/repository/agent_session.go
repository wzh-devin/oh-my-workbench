package repository

import (
	"context"
	"database/sql"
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
	WorkspaceID     *int64
	CreateRequestID string
	Title           string
	Version         int
	LastMessageSeq  int64
	LastEventSeq    int64
	Config          json.RawMessage `gorm:"type:jsonb"`
	ArchivedAt      *time.Time
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

func (AgentSession) TableName() string { return "omw_agent_session" }

// AgentSessionRepository 通过 Store 装配，会话存取与事务方法后续按业务入口补充。
type AgentSessionRepository struct{ *Store }

// ReadSnapshot 在同一个数据库视图中读取消息、Run 和事件水位。
func (r *AgentSessionRepository) ReadSnapshot(ctx context.Context, fn func(*Store) error) error {
	return agentStorageError(r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(New(tx, r.rdb))
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true}))
}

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

// SaveMessageWatermark commits app references alongside the message sequence under the session lock.
func (r *AgentSessionRepository) SaveMessageWatermark(ctx context.Context, record AgentSession) error {
	return agentStorageError(r.db.WithContext(ctx).Model(&AgentSession{}).Where("id = ?", record.ID).
		Updates(map[string]any{"last_message_seq": record.LastMessageSeq, "config": record.Config, "title": record.Title, "updated_at": record.UpdatedAt}).Error)
}

// SaveConfig 只替换会话配置，不改变会话列表排序所用的更新时间。
func (r *AgentSessionRepository) SaveConfig(ctx context.Context, id int64, config json.RawMessage) error {
	return agentStorageError(r.db.WithContext(ctx).Model(&AgentSession{}).Where("id = ?", id).
		Update("config", config).Error)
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
	return r.GetByRequestID(ctx, record.CreateRequestID)
}

// GetByRequestID recovers a successful session creation even if the workspace selection has changed.
func (r *AgentSessionRepository) GetByRequestID(ctx context.Context, id string) (AgentSession, error) {
	var record AgentSession
	err := r.db.WithContext(ctx).Where("create_request_id = ?", id).Take(&record).Error
	return record, agentStorageError(err)
}

func (p sessionCursorPosition) Valid() bool {
	return !p.UpdatedAt.IsZero() && p.ID > 0
}

// List 按更新时间倒序游标分页查询活跃会话。
func (r *AgentSessionRepository) List(
	ctx context.Context,
	limit int,
	token string,
) ([]AgentSession, string, error) {
	return r.Search(ctx, limit, token, false, "")
}

// Search pages sessions by archive status and optionally matches literal text in titles.
func (r *AgentSessionRepository) Search(
	ctx context.Context,
	limit int,
	token string,
	archived bool,
	keyword string,
) ([]AgentSession, string, error) {
	query := r.db.Model(&AgentSession{})
	scope := "pg:agent.sessions:active:updated_at-desc:id-desc"
	if archived {
		query = query.Where("archived_at IS NOT NULL")
		scope = "pg:agent.sessions:archived:updated_at-desc:id-desc"
	} else {
		query = query.Where("archived_at IS NULL")
		if keyword == "" {
			// 未搜索时侧栏只展示活跃工作区下的会话，避免已归档或解除关联工作区的会话占满分页并触发无效的“加载更多”。
			query = query.Where(
				"workspace_id IS NOT NULL AND EXISTS (SELECT 1 FROM omw_agent_workspace w WHERE w.id = omw_agent_session.workspace_id AND w.archived_at IS NULL)",
			)
		}
	}
	if keyword != "" {
		query = query.Where("strpos(lower(title), lower(?)) > 0", keyword)
		scope += ":" + keyword
	}
	query = query.Order("updated_at DESC").Order("id DESC")

	return postgresCursorPage(
		ctx,
		query,
		cursor.Options{
			Limit:  limit,
			Cursor: token,
			Scope:  scope,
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

// SetArchived 更新会话归档时间（archived=true 移入归档桶，false 恢复至主列表）。
func (r *AgentSessionRepository) SetArchived(ctx context.Context, id int64, archivedAt *time.Time, updatedAt time.Time) error {
	result := r.db.WithContext(ctx).Model(&AgentSession{}).
		Where("id = ?", id).
		Updates(map[string]any{
			"archived_at": archivedAt,
			"updated_at":  updatedAt,
		})
	if result.Error != nil {
		return agentStorageError(result.Error)
	}
	if result.RowsAffected == 0 {
		return agentStorageError(gorm.ErrRecordNotFound)
	}
	return nil
}

// ClearWorkspace 解除指定工作区下所有会话的绑定，避免工作区永久删除后会话成为孤儿记录。
func (r *AgentSessionRepository) ClearWorkspace(ctx context.Context, workspaceID int64) error {
	err := r.db.WithContext(ctx).
		Model(&AgentSession{}).
		Where("workspace_id = ?", workspaceID).
		Update("workspace_id", nil).Error
	return agentStorageError(err)
}

// DeletePermanently 在同一事务中彻底删除会话及其关联的事件、执行和消息记录。
func (r *AgentSessionRepository) DeletePermanently(ctx context.Context, id int64) error {
	if err := r.db.WithContext(ctx).Where("session_id = ?", id).Delete(&AgentRunEvent{}).Error; err != nil {
		return agentStorageError(err)
	}
	if err := r.db.WithContext(ctx).Where("session_id = ?", id).Delete(&AgentRun{}).Error; err != nil {
		return agentStorageError(err)
	}
	if err := r.db.WithContext(ctx).Where("session_id = ?", id).Delete(&AgentMessage{}).Error; err != nil {
		return agentStorageError(err)
	}
	result := r.db.WithContext(ctx).Where("id = ?", id).Delete(&AgentSession{})
	if result.Error != nil {
		return agentStorageError(result.Error)
	}
	if result.RowsAffected == 0 {
		return agentStorageError(gorm.ErrRecordNotFound)
	}
	return nil
}
