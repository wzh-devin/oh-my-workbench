package repository

import (
	"context"
	"encoding/json"
	"time"
)

// AgentPluginSource is a marketplace source. Catalog is a cache derived from CommitSHA.
type AgentPluginSource struct {
	ID        int64 `gorm:"primaryKey;autoIncrement:false"`
	Format    string
	Repo      string
	Ref       string
	CommitSHA string
	Title     string
	Catalog   json.RawMessage `gorm:"type:jsonb"`
	SyncedAt  *time.Time
	LastError string
	Version   int
	CreatedAt time.Time
	UpdatedAt time.Time
}

func (AgentPluginSource) TableName() string { return "omw_agent_plugin_source" }

// Sources lists all sources, newest first.
func (r *AgentPluginSourceRepository) Sources(ctx context.Context) ([]AgentPluginSource, error) {
	records := make([]AgentPluginSource, 0)
	err := r.db.WithContext(ctx).Order("created_at DESC, id DESC").Find(&records).Error
	return records, pluginStorageError(err)
}

// Source reads one source.
func (r *AgentPluginSourceRepository) Source(ctx context.Context, id int64) (AgentPluginSource, error) {
	var record AgentPluginSource
	err := r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error
	return record, pluginStorageError(err)
}

// CreateSource inserts a source; a duplicate format, repo and ref is a conflict.
func (r *AgentPluginSourceRepository) CreateSource(ctx context.Context, record *AgentPluginSource) error {
	return pluginStorageError(r.db.WithContext(ctx).Create(record).Error)
}

// SaveSource writes a synced catalog. The caller owns the version check.
func (r *AgentPluginSourceRepository) SaveSource(ctx context.Context, record *AgentPluginSource) error {
	return pluginStorageError(r.db.WithContext(ctx).Save(record).Error)
}

// DeleteSource removes a source. Installs keep their releases; their source_id becomes NULL.
func (r *AgentPluginSourceRepository) DeleteSource(ctx context.Context, id int64) error {
	return pluginStorageError(r.db.WithContext(ctx).Delete(&AgentPluginSource{}, "id = ?", id).Error)
}

// AgentPluginSourceRepository persists marketplace sources.
type AgentPluginSourceRepository struct{ *Store }
