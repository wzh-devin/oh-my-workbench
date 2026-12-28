package repository

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// SandboxProfile stores an editable preset. Consumers copy settings so edits cannot mutate a deployment.
type SandboxProfile struct {
	ID          int64           `gorm:"primaryKey;autoIncrement:false" json:"id,string"`
	Name        string          `json:"name"`
	Version     int             `json:"version"`
	Enabled     bool            `json:"enabled"`
	Environment json.RawMessage `gorm:"type:jsonb" json:"environment"`
	UpdatedAt   time.Time       `json:"updatedAt"`
}

// TableName fixes the shared sandbox catalog's table.
func (SandboxProfile) TableName() string { return "omw_sandbox_profile" }

type SandboxProfileRepository struct{ *Store }

var ErrProfileName = errors.New("环境名称已存在，请换一个名称")

// List returns the current revisions, optionally suppressing disabled profiles at selection time.
func (r *SandboxProfileRepository) List(ctx context.Context, activeOnly bool) ([]SandboxProfile, error) {
	rows := make([]SandboxProfile, 0)
	query := r.db.WithContext(ctx)
	if activeOnly {
		query = query.Where("enabled")
	}
	err := query.Order("updated_at DESC, id DESC").Find(&rows).Error
	return rows, err
}

// Save atomically advances exactly the displayed revision or creates a new named profile.
func (r *SandboxProfileRepository) Save(ctx context.Context, item SandboxProfile) (bool, error) {
	q := r.db.WithContext(ctx)
	if item.Version == 1 {
		q = q.Create(&item)
	} else {
		q = q.Model(&item).Where("version = ?", item.Version-1).Select("name", "version", "environment", "updated_at").Updates(&item)
	}
	var pg *pgconn.PgError
	if errors.As(q.Error, &pg) && pg.ConstraintName == "omw_sandbox_profile_name" {
		return false, ErrProfileName
	}
	return q.RowsAffected == 1, q.Error
}

// SetEnabled excludes a preset from future choices without altering saved workspace and app copies.
func (r *SandboxProfileRepository) SetEnabled(ctx context.Context, id int64, version int, enabled bool) (bool, error) {
	result := r.db.WithContext(ctx).Model(&SandboxProfile{}).Where("id=? AND version=?", id, version).Updates(map[string]any{"enabled": enabled, "updated_at": time.Now(), "version": version + 1})
	return result.RowsAffected == 1, result.Error
}

// Delete only removes the disabled revision that was confirmed in the UI.
func (r *SandboxProfileRepository) Delete(ctx context.Context, id int64, version int) (bool, error) {
	result := r.db.WithContext(ctx).Where("id=? AND version=? AND NOT enabled", id, version).Delete(&SandboxProfile{})
	return result.RowsAffected == 1, result.Error
}
