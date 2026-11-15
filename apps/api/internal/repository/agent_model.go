package repository

import (
	"context"
	"encoding/json"
	"time"

	"gorm.io/gorm/clause"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

type AgentModel struct {
	ID             int64 `gorm:"primaryKey;autoIncrement:false"`
	ProviderID     int64
	ModelID        string
	Name           string
	Enabled        bool
	Config         json.RawMessage `gorm:"type:jsonb"`
	Validation     json.RawMessage `gorm:"type:jsonb"`
	Version        int
	ConfigRevision int
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

func (AgentModel) TableName() string { return "omw_agent_model" }

func NewAgentModel(providerID int64) AgentModel {
	now := time.Now().UTC()
	return AgentModel{
		ID: idgen.Next(), ProviderID: providerID, Enabled: true,
		Config: json.RawMessage(`{}`), Validation: json.RawMessage(`{}`),
		Version: 1, ConfigRevision: 1, CreatedAt: now, UpdatedAt: now,
	}
}

type AgentModelRepository struct{ *Store }

func (r *AgentModelRepository) Get(ctx context.Context, id int64) (AgentModel, error) {
	var record AgentModel
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&record).Error
	return record, agentStorageError(err)
}

func (r *AgentModelRepository) List(ctx context.Context, providerID *int64) ([]AgentModel, error) {
	records := make([]AgentModel, 0)
	query := r.db.WithContext(ctx)
	if providerID != nil {
		query = query.Where("provider_id = ?", *providerID)
	}
	err := query.Order("created_at ASC, id ASC").Find(&records).Error
	return records, err
}

func (r *AgentModelRepository) Lock(ctx context.Context, id int64) (AgentModel, error) {
	var record AgentModel
	err := r.db.WithContext(ctx).Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ?", id).First(&record).Error
	return record, agentStorageError(err)
}

func (r *AgentModelRepository) HasProvider(ctx context.Context, providerID int64) (bool, error) {
	var record AgentModel
	result := r.db.WithContext(ctx).Select("id").Where("provider_id = ?", providerID).Limit(1).Find(&record)
	return result.RowsAffected > 0, agentStorageError(result.Error)
}

func (r *AgentModelRepository) Create(ctx context.Context, record *AgentModel) error {
	return agentStorageError(r.db.WithContext(ctx).Create(record).Error)
}

func (r *AgentModelRepository) Update(ctx context.Context, record AgentModel, version int) error {
	result := r.db.WithContext(ctx).Model(&AgentModel{}).
		Where("id = ? AND version = ?", record.ID, version).
		Updates(map[string]any{
			"provider_id": record.ProviderID, "model_id": record.ModelID,
			"name": record.Name, "enabled": record.Enabled, "config": record.Config,
			"validation": record.Validation, "version": record.Version,
			"config_revision": record.ConfigRevision, "updated_at": record.UpdatedAt,
		})
	if result.Error != nil {
		return agentStorageError(result.Error)
	}
	if result.RowsAffected != 1 {
		return agent_domain.ErrConflict
	}
	return nil
}

func (r *AgentModelRepository) Delete(ctx context.Context, id int64, version int) error {
	result := r.db.WithContext(ctx).Where("id = ? AND version = ?", id, version).Delete(&AgentModel{})
	if result.Error != nil {
		return agentStorageError(result.Error)
	}
	if result.RowsAffected != 1 {
		return agent_domain.ErrConflict
	}
	return nil
}
