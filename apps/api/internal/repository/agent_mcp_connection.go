package repository

import (
	"context"
	"encoding/json"
	"time"

	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
)

// AgentMCPConnection is the configured endpoint of one MCP server of an install.
type AgentMCPConnection struct {
	ID         int64 `gorm:"primaryKey;autoIncrement:false"`
	InstallID  int64
	ServerName string
	URL        string
	Auth       string
	Credential []byte
	Revision   int
	Tools      json.RawMessage `gorm:"type:jsonb"`
	Status     string
	LastError  string
	CheckedAt  *time.Time
	Version    int
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

func (AgentMCPConnection) TableName() string { return "omw_agent_mcp_connection" }

// Connections lists the connections of the given installs, or all when ids is empty.
func (r *AgentMCPConnectionRepository) Connections(ctx context.Context, ids ...int64) ([]AgentMCPConnection, error) {
	records := make([]AgentMCPConnection, 0)
	query := r.db.WithContext(ctx).Order("created_at, id")
	if len(ids) > 0 {
		query = query.Where("install_id IN ?", ids)
	}
	return records, pluginStorageError(query.Find(&records).Error)
}

// Connection reads one connection.
func (r *AgentMCPConnectionRepository) Connection(ctx context.Context, id int64) (AgentMCPConnection, error) {
	var record AgentMCPConnection
	err := r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error
	return record, pluginStorageError(err)
}

// CreateConnection inserts a connection.
func (r *AgentMCPConnectionRepository) CreateConnection(ctx context.Context, record *AgentMCPConnection) error {
	return pluginStorageError(r.db.WithContext(ctx).Create(record).Error)
}

// UpdateConnection writes a connection only if its version is unchanged, then bumps the version.
func (r *AgentMCPConnectionRepository) UpdateConnection(ctx context.Context, record *AgentMCPConnection) error {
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

// DeleteConnection removes one connection.
func (r *AgentMCPConnectionRepository) DeleteConnection(ctx context.Context, id int64) error {
	return pluginStorageError(r.db.WithContext(ctx).Delete(&AgentMCPConnection{}, "id = ?", id).Error)
}

// AgentMCPConnectionRepository persists MCP connections of installs.
type AgentMCPConnectionRepository struct{ *Store }
