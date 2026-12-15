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

// SaveSystemValue 以版本号保存系统作用域（user_id = 0）的一项 Agent 设置，如偏好与 Trace 告警阈值；
// version 为 0 表示首次创建，版本不匹配返回 ErrConflict。
func (r *SystemSettingRepository) SaveSystemValue(ctx context.Context, key string, value []byte, version int) (SystemSetting, error) {
	now := time.Now().UTC()
	if version == 0 {
		record := SystemSetting{ID: idgen.Next(), UserID: 0, Key: key, Value: value, Version: 1, CreatedAt: now, UpdatedAt: now}
		return record, agentStorageError(r.db.WithContext(ctx).Create(&record).Error)
	}
	result := r.db.WithContext(ctx).Model(&SystemSetting{}).
		Where("user_id = 0 AND key = ? AND version = ?", key, version).
		Updates(map[string]any{"value": value, "version": version + 1, "updated_at": now})
	if result.Error != nil {
		return SystemSetting{}, result.Error
	}
	if result.RowsAffected != 1 {
		return SystemSetting{}, agent_domain.ErrConflict
	}
	return r.Get(ctx, 0, key)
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
	_, err = r.SaveSystemValue(ctx, agent_domain.PreferencesKey, raw, record.Version)
	return err
}
