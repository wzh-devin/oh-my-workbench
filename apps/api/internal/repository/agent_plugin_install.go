package repository

import (
	"context"
	"errors"

	"encoding/json"
	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"
	"time"

	"gorm.io/gorm/clause"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
)

// AgentPluginInstall is one installed package, local skill or manual connection.
type AgentPluginInstall struct {
	ID              int64 `gorm:"primaryKey;autoIncrement:false"`
	Kind            string
	SourceKey       string
	SourceID        *int64
	EntryName       string
	Title           string
	Release         json.RawMessage `gorm:"type:jsonb"`
	PreviousRelease json.RawMessage `gorm:"type:jsonb"`
	Components      json.RawMessage `gorm:"type:jsonb"`
	Enabled         bool
	Version         int
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

func (AgentPluginInstall) TableName() string { return "omw_agent_plugin_install" }

// Installs lists all installs in creation order.
func (r *AgentPluginInstallRepository) Installs(ctx context.Context) ([]AgentPluginInstall, error) {
	records := make([]AgentPluginInstall, 0)
	err := r.db.WithContext(ctx).Order("created_at, id").Find(&records).Error
	return records, pluginStorageError(err)
}

// Install reads one install.
func (r *AgentPluginInstallRepository) Install(ctx context.Context, id int64) (AgentPluginInstall, error) {
	var record AgentPluginInstall
	err := r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error
	return record, pluginStorageError(err)
}

// LockInstall reads one install FOR UPDATE inside a transaction.
func (r *AgentPluginInstallRepository) LockInstall(ctx context.Context, id int64) (AgentPluginInstall, error) {
	var record AgentPluginInstall
	err := r.db.WithContext(ctx).Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", id).Take(&record).Error
	return record, pluginStorageError(err)
}

// FindInstall reads the install with a stable identity, if any.
func (r *AgentPluginInstallRepository) FindInstall(ctx context.Context, kind, sourceKey, entry string) (AgentPluginInstall, error) {
	var record AgentPluginInstall
	err := r.db.WithContext(ctx).Where("kind = ? AND source_key = ? AND entry_name = ?", kind, sourceKey, entry).Take(&record).Error
	return record, pluginStorageError(err)
}

// CreateInstall inserts an install.
func (r *AgentPluginInstallRepository) CreateInstall(ctx context.Context, record *AgentPluginInstall) error {
	return pluginStorageError(r.db.WithContext(ctx).Create(record).Error)
}

// UpdateInstall writes an install only if its version is unchanged, then bumps the version.
func (r *AgentPluginInstallRepository) UpdateInstall(ctx context.Context, record *AgentPluginInstall) error {
	expected := record.Version
	record.Version++
	result := r.db.WithContext(ctx).Model(record).Where("version = ?", expected).Select("*").Omit("created_at").Updates(record)
	if result.Error != nil {
		record.Version = expected
		return pluginStorageError(result.Error)
	}
	if result.RowsAffected != 1 {
		record.Version = expected
		return plugin_domain.ErrConflict
	}
	return nil
}

// DeleteInstall removes an install; its connections cascade.
func (r *AgentPluginInstallRepository) DeleteInstall(ctx context.Context, id int64) error {
	return pluginStorageError(r.db.WithContext(ctx).Delete(&AgentPluginInstall{}, "id = ?", id).Error)
}

// AgentPluginInstallRepository persists installs; Write opens the transaction shared by all plugin tables.
type AgentPluginInstallRepository struct{ *Store }

// pluginStorageError maps storage failures to plugin domain errors.
func pluginStorageError(err error) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return plugin_domain.ErrNotFound
	}
	var pgError *pgconn.PgError
	if errors.As(err, &pgError) && pgError.Code == "23505" {
		return plugin_domain.ErrConflict
	}
	return err
}

// Write runs fn in one transaction.
func (r *AgentPluginInstallRepository) Write(ctx context.Context, fn func(*Store) error) error {
	return pluginStorageError(r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(New(tx, r.rdb))
	}))
}
