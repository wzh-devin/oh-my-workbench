package repository

import (
	"context"
	"encoding/json"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// AgentWorkspace 表示一个持久化工作空间的数据库记录，只保存元数据与目录键。
type AgentWorkspace struct {
	ID         int64 `gorm:"primaryKey;autoIncrement:false"`
	Name       string
	Kind       string
	RootKey    string
	Status     string
	IsDefault  bool
	Version    int
	Config     json.RawMessage `gorm:"type:jsonb"`
	ArchivedAt *time.Time
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

func (AgentWorkspace) TableName() string { return "omw_agent_workspace" }

// AgentWorkspaceRepository 管理工作空间元数据的持久化存取，通过 Store 统一装配。
type AgentWorkspaceRepository struct{ *Store }

// Write 在同一数据库事务内执行多步读写，避免业务层直接持有 gorm.DB。
func (r *AgentWorkspaceRepository) Write(ctx context.Context, fn func(*Store) error) error {
	return agentStorageError(r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(New(tx, r.rdb))
	}))
}

// Get 按主键查询单个工作空间；记录不存在时返回 gorm.ErrRecordNotFound。
func (r *AgentWorkspaceRepository) Get(ctx context.Context, id int64) (AgentWorkspace, error) {
	var record AgentWorkspace
	err := r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error
	return record, agentStorageError(err)
}

// ActiveByRoot resolves a trusted session storage key to its persistent workspace identity.
func (r *AgentWorkspaceRepository) ActiveByRoot(ctx context.Context, key string) (AgentWorkspace, error) {
	var record AgentWorkspace
	err := r.db.WithContext(ctx).Where("root_key = ? AND archived_at IS NULL", key).Take(&record).Error
	return record, agentStorageError(err)
}

// Lock 在事务内以 FOR UPDATE 锁定指定工作空间，用于串行化状态变更与删除。
func (r *AgentWorkspaceRepository) Lock(ctx context.Context, id int64) (AgentWorkspace, error) {
	var record AgentWorkspace
	err := r.db.WithContext(ctx).
		Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ?", id).
		Take(&record).Error
	return record, agentStorageError(err)
}

// List 返回活跃（未归档）工作空间列表；无数据时保证返回空切片。
func (r *AgentWorkspaceRepository) List(ctx context.Context) ([]AgentWorkspace, error) {
	return r.ListByArchived(ctx, false)
}

// ListByArchived 按归档状态过滤，默认工作区排在最前。
func (r *AgentWorkspaceRepository) ListByArchived(ctx context.Context, archived bool) ([]AgentWorkspace, error) {
	records := make([]AgentWorkspace, 0)
	query := r.db.WithContext(ctx).Model(&AgentWorkspace{})
	if archived {
		query = query.Where("archived_at IS NOT NULL")
	} else {
		query = query.Where("archived_at IS NULL")
	}
	err := query.
		Order("is_default DESC, updated_at DESC, id DESC").
		Find(&records).Error
	return records, agentStorageError(err)
}

// LockForSession 读取并锁定会话目标，避免会话创建时工作区被同时删除。
func (r *AgentWorkspaceRepository) LockForSession(ctx context.Context, id *int64) (AgentWorkspace, error) {
	var record AgentWorkspace
	query := r.db.WithContext(ctx).Clauses(clause.Locking{Strength: "SHARE"}).Where("archived_at IS NULL")
	if id != nil {
		query = query.Where("id = ?", *id)
	}
	err := query.Order("is_default DESC, updated_at DESC, id DESC").Take(&record).Error
	return record, agentStorageError(err)
}

// SetDefault switches the designation within the caller's transaction.
func (r *AgentWorkspaceRepository) SetDefault(ctx context.Context, id int64, version int) (bool, error) {
	if err := r.db.WithContext(ctx).Model(&AgentWorkspace{}).Where("is_default AND id <> ?", id).Updates(map[string]any{
		"is_default": false, "version": gorm.Expr("version + 1"),
	}).Error; err != nil {
		return false, agentStorageError(err)
	}
	result := r.db.WithContext(ctx).Model(&AgentWorkspace{}).Where("id = ? AND version = ? AND archived_at IS NULL", id, version).Updates(map[string]any{
		"is_default": true, "version": version + 1,
	})
	return result.RowsAffected == 1, agentStorageError(result.Error)
}

// Create 插入一条新的工作空间记录；root_key 冲突等存储异常通过 agentStorageError 转换。
func (r *AgentWorkspaceRepository) Create(ctx context.Context, record AgentWorkspace) error {
	err := r.db.WithContext(ctx).Create(&record).Error
	return agentStorageError(err)
}

// Update 基于期望版本号执行 CAS 更新（同时将 version 递增 1），返回是否命中更新。
func (r *AgentWorkspaceRepository) Update(ctx context.Context, record AgentWorkspace, expectedVersion int) (bool, error) {
	res := r.db.WithContext(ctx).
		Model(&AgentWorkspace{}).
		Where("id = ? AND version = ?", record.ID, expectedVersion).
		Updates(map[string]any{
			"name":       record.Name,
			"status":     record.Status,
			"config":     record.Config,
			"version":    expectedVersion + 1,
			"updated_at": record.UpdatedAt,
		})
	return res.RowsAffected == 1, agentStorageError(res.Error)
}

// SetArchived 基于期望版本号更新工作区归档时间（archivedAt 非空表示归档，nil 表示恢复），返回是否命中更新。
func (r *AgentWorkspaceRepository) SetArchived(ctx context.Context, id int64, expectedVersion int, archivedAt *time.Time, updatedAt time.Time) (bool, error) {
	res := r.db.WithContext(ctx).
		Model(&AgentWorkspace{}).
		Where("id = ? AND version = ?", id, expectedVersion).
		Updates(map[string]any{
			"archived_at": archivedAt,
			"version":     expectedVersion + 1,
			"updated_at":  updatedAt,
		})
	return res.RowsAffected == 1, agentStorageError(res.Error)
}

// Delete 基于期望版本号删除工作空间记录，返回是否命中删除。
func (r *AgentWorkspaceRepository) Delete(ctx context.Context, id int64, expectedVersion int) (bool, error) {
	res := r.db.WithContext(ctx).
		Where("id = ? AND version = ?", id, expectedVersion).
		Delete(&AgentWorkspace{})
	return res.RowsAffected == 1, agentStorageError(res.Error)
}
