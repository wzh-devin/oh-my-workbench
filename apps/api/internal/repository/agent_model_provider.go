package repository

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"gorm.io/gorm/clause"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

type AgentModelProvider struct {
	ID                   int64 `gorm:"primaryKey;autoIncrement:false"`
	PresetID             string
	Name                 string
	Enabled              bool
	Config               json.RawMessage `gorm:"type:jsonb"`
	CredentialCiphertext []byte          `json:"-"`
	Validation           json.RawMessage `gorm:"type:jsonb"`
	Version              int
	ConfigRevision       int
	CreatedAt            time.Time
	UpdatedAt            time.Time
}

type AgentModelProviderRepository struct {
	*Store
}

const openRouterCatalogKey = "agent:catalog:openrouter:public:v1"

// OpenRouterCatalog 读取公开目录，缓存未命中时返回 nil。
func (r *AgentModelProviderRepository) OpenRouterCatalog(ctx context.Context) ([]agent_dto.CatalogModel, error) {
	if r.rdb == nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
	defer cancel()
	data, err := r.rdb.Get(ctx, openRouterCatalogKey).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var models []agent_dto.CatalogModel
	if err := json.Unmarshal(data, &models); err != nil {
		return nil, err
	}
	return models, nil
}

// CacheOpenRouterCatalog 仅保存匿名模型元数据，不缓存服务商连接或工作区的开关。
func (r *AgentModelProviderRepository) CacheOpenRouterCatalog(ctx context.Context, models []agent_dto.CatalogModel) error {
	if r.rdb == nil {
		return nil
	}
	data, err := json.Marshal(models)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 250*time.Millisecond)
	defer cancel()
	return r.rdb.Set(ctx, openRouterCatalogKey, data, time.Hour).Err()
}

func (AgentModelProvider) TableName() string { return "omw_agent_model_provider" }

func InitAgentModelProvider() AgentModelProvider {
	now := time.Now().UTC()
	return AgentModelProvider{
		ID: idgen.Next(), PresetID: "custom", Enabled: true,
		Config: json.RawMessage(`{}`), Validation: json.RawMessage(`{}`),
		Version: 1, ConfigRevision: 1, CreatedAt: now, UpdatedAt: now,
	}
}

func (r *AgentModelProviderRepository) List(
	ctx context.Context,
) ([]AgentModelProvider, error) {
	records := make([]AgentModelProvider, 0)

	err := r.db.WithContext(ctx).Order("created_at ASC, id ASC").
		Find(&records).Error
	if err != nil {
		return nil, err
	}

	return records, nil
}

func (r *AgentModelProviderRepository) Get(ctx context.Context, id int64) (AgentModelProvider, error) {
	var record AgentModelProvider
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&record).Error
	return record, agentStorageError(err)
}

// Write 中只能执行数据库操作，供应商调用须在事务外完成。
func (r *AgentModelProviderRepository) Write(ctx context.Context, fn func(*Store) error) error {
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(New(tx, r.rdb))
	})
	return agentStorageError(err)
}

func agentStorageError(err error) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return agent_domain.ErrNotFound
	}
	var pgError *pgconn.PgError
	if errors.As(err, &pgError) && pgError.Code == "23505" {
		if pgError.ConstraintName == "omw_agent_model_provider_name_key" {
			return agent_domain.ErrProviderNameExists
		}
		return agent_domain.ErrConflict
	}
	return err
}

func (r *AgentModelProviderRepository) Lock(ctx context.Context, id int64) (AgentModelProvider, error) {
	var record AgentModelProvider
	err := r.db.WithContext(ctx).Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ?", id).First(&record).Error
	return record, agentStorageError(err)
}

func (r *AgentModelProviderRepository) Create(ctx context.Context, record *AgentModelProvider) error {
	return agentStorageError(r.db.WithContext(ctx).Create(record).Error)
}

// NameExists 使用与唯一索引相同的规范化表达式，只读取一个命中；最终并发约束仍由索引负责。
func (r *AgentModelProviderRepository) NameExists(ctx context.Context, name string, excludeID int64) (bool, error) {
	var record AgentModelProvider
	result := r.db.WithContext(ctx).Select("id").Where("lower(btrim(name)) = lower(btrim(?)) AND id <> ?", name, excludeID).Limit(1).Find(&record)
	return result.RowsAffected != 0, result.Error
}

func (r *AgentModelProviderRepository) Update(ctx context.Context, record AgentModelProvider, version int) error {
	result := r.db.WithContext(ctx).Model(&AgentModelProvider{}).
		Where("id = ? AND version = ?", record.ID, version).
		Updates(map[string]any{
			"preset_id": record.PresetID, "name": record.Name, "enabled": record.Enabled,
			"config": record.Config, "credential_ciphertext": record.CredentialCiphertext,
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

func (r *AgentModelProviderRepository) Delete(ctx context.Context, id int64, version int) error {
	result := r.db.WithContext(ctx).Where("id = ? AND version = ?", id, version).
		Delete(&AgentModelProvider{})
	if result.Error != nil {
		return agentStorageError(result.Error)
	}
	if result.RowsAffected != 1 {
		return agent_domain.ErrConflict
	}
	return nil
}

// RotateCredential commits a token renewal only while the original encrypted pair is current.
func (r *AgentModelProviderRepository) RotateCredential(ctx context.Context, id int64, previous, next []byte) error {
	result := r.db.WithContext(ctx).Model(&AgentModelProvider{}).
		Where("id = ? AND credential_ciphertext = ?", id, previous).
		UpdateColumn("credential_ciphertext", next)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return agent_domain.ErrConflict
	}
	return nil
}

// RecordValidation 仅记录当前配置的检查结果，不更改用户配置或编辑版本。
func (r *AgentModelProviderRepository) RecordValidation(ctx context.Context, id int64, version int, validation json.RawMessage) error {
	result := r.db.WithContext(ctx).Model(&AgentModelProvider{}).Where("id = ? AND version = ?", id, version).Update("validation", validation)
	if result.Error != nil {
		return agentStorageError(result.Error)
	}
	if result.RowsAffected != 1 {
		return agent_domain.ErrConflict
	}
	return nil
}
