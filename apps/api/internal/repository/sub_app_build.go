package repository

import (
	"context"
	"encoding/json"
	"time"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

// SubAppBuildRepository owns the active build slot and the history of attempts.
type SubAppBuildRepository struct{ *Store }

// BuildLog records a safe event within the current phase.
type BuildLog struct {
	At      time.Time `json:"at"`
	Message string    `json:"message"`
}

// BuildStep keeps the original transition time independent of subsequent progress.
type BuildStep struct {
	Logs    []BuildLog `json:"logs,omitempty"`
	Omitted int        `json:"omitted,omitempty"`
	Phase   string     `json:"phase"`
	At      time.Time  `json:"at"`
}

// SubAppBuild preserves the operator's input and progress independently of the browser session.
type SubAppBuild struct {
	Steps      []BuildStep     `gorm:"serializer:json;type:jsonb" json:"steps"`
	ID         int64           `gorm:"primaryKey;autoIncrement:false" json:"id,string"`
	AppID      int64           `json:"-"`
	Source     json.RawMessage `gorm:"type:jsonb" json:"source"`
	Revision   string          `json:"revision"`
	Publish    bool            `json:"publish"`
	Phase      string          `json:"phase"`
	Message    string          `json:"message"`
	ReleaseID  *int64          `json:"releaseId,string,omitempty"`
	CreatedAt  time.Time       `json:"createdAt"`
	FinishedAt *time.Time      `json:"finishedAt,omitempty"`
}

// Log appends to the current phase, retaining a bounded tail even for large Dockerfiles.
func (b *SubAppBuild) Log(message string) {
	const limit = 120
	step := &b.Steps[len(b.Steps)-1]
	if len(step.Logs) == limit {
		step.Logs = step.Logs[1:]
		step.Omitted++
	}
	step.Logs = append(step.Logs, BuildLog{At: time.Now(), Message: message})
}

// TableName maps manual build attempts to the application schema.
func (SubAppBuild) TableName() string { return "omw_sub_app_build" }

// CreateBuild reserves an active slot or records a completed synchronous workspace build.
func (r *SubAppBuildRepository) CreateBuild(ctx context.Context, b *SubAppBuild) error {
	if b.FinishedAt == nil {
		b.Steps = []BuildStep{{Phase: b.Phase, At: b.CreatedAt}}
	}
	return subAppError(r.db.WithContext(ctx).Create(b).Error)
}

// SaveBuild advances an existing job without resurrecting interrupted or deleted work.
func (r *SubAppBuildRepository) SaveBuild(ctx context.Context, b *SubAppBuild) error {
	if b.Steps[len(b.Steps)-1].Phase != b.Phase {
		b.Steps = append(b.Steps, BuildStep{Phase: b.Phase, At: time.Now()})
	}
	result := r.db.WithContext(ctx).Model(b).Where("finished_at IS NULL").Select("steps", "revision", "release_id", "phase", "message", "finished_at").Updates(b)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return subapp_domain.ErrConflict
	}
	return nil
}

// Build reads one attempt within its installation, including attempts outside the recent history.
func (r *SubAppBuildRepository) Build(ctx context.Context, appID, buildID int64) (SubAppBuild, error) {
	var job SubAppBuild
	err := r.db.WithContext(ctx).Where("app_id=? AND id=?", appID, buildID).Take(&job).Error
	return job, subAppError(err)
}

// Builds returns recent attempts including any running build.
func (r *SubAppBuildRepository) Builds(ctx context.Context, id int64) ([]SubAppBuild, error) {
	rows := []SubAppBuild{}
	return rows, r.db.WithContext(ctx).Where("app_id=?", id).Order("id DESC").Limit(10).Find(&rows).Error
}

// InterruptBuilds closes unfinished attempts before the single controller accepts new requests.
func (r *SubAppBuildRepository) InterruptBuilds(ctx context.Context) error {
	return r.db.WithContext(ctx).Model(&SubAppBuild{}).Where("finished_at IS NULL").Updates(map[string]any{"finished_at": time.Now(), "phase": subapp_domain.BuildFailed, "message": "工作台已重启，请核对部署记录后按需重试"}).Error
}
