package repository

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// SaveAgentPreferences 复用系统设置表的全局作用域；首次保存与并发修改均使用版本控制。
func (r *SystemSettingRepository) SaveAgentPreferences(ctx context.Context, value []byte, version int) (SystemSetting, error) {
	now := time.Now().UTC()
	if version == 0 {
		record := SystemSetting{ID: idgen.Next(), UserID: 0, Key: agent_domain.PreferencesKey, Value: value, Version: 1, CreatedAt: now, UpdatedAt: now}
		return record, agentStorageError(r.db.WithContext(ctx).Create(&record).Error)
	}
	result := r.db.WithContext(ctx).Model(&SystemSetting{}).
		Where("user_id = 0 AND key = ? AND version = ?", agent_domain.PreferencesKey, version).
		Updates(map[string]any{"value": value, "version": version + 1, "updated_at": now})
	if result.Error != nil {
		return SystemSetting{}, result.Error
	}
	if result.RowsAffected != 1 {
		return SystemSetting{}, agent_domain.ErrConflict
	}
	return r.Get(ctx, 0, agent_domain.PreferencesKey)
}

// ClearAgentDefaultModel 在模型删除事务内执行；锁顺序始终为服务商、模型、偏好。
func (r *SystemSettingRepository) ClearAgentDefaultModel(ctx context.Context, ids []int64) error {
	var record SystemSetting
	err := r.db.WithContext(ctx).Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("user_id = 0 AND key = ?", agent_domain.PreferencesKey).First(&record).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	var value struct {
		DefaultModelID *int64 `json:"defaultModelId,string"`
	}
	if err := json.Unmarshal(record.Value, &value); err != nil {
		return err
	}
	if value.DefaultModelID == nil || !slices.Contains(ids, *value.DefaultModelID) {
		return nil
	}
	value.DefaultModelID = nil
	raw, err := json.Marshal(value)
	if err != nil {
		return err
	}
	_, err = r.SaveAgentPreferences(ctx, raw, record.Version)
	return err
}
