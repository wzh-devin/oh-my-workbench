package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	redis "github.com/redis/go-redis/v9"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

// LegacyProject reads only the original workbench project identity, never saved environment settings.
type LegacyProject struct {
	WorkspaceID int64  `json:"workspaceId,string"`
	Root        string `json:"root"`
	Output      string `json:"output"`
	Template    string `json:"template"`
	Command     string `json:"command"`
}

// SubApp is one app served by the gateway.
type SubApp struct {
	LegacyProject      *LegacyProject  `gorm:"column:project;serializer:json;->;-:migration"`
	DisplaySource      string          `gorm:"->;-:migration"`
	DisplayReleaseID   int64           `gorm:"->;-:migration"`
	DisplayVersion     string          `gorm:"->;-:migration"`
	DisplayDigest      string          `gorm:"->;-:migration"`
	ReleaseDescription string          `gorm:"->;-:migration"`
	Icon               string          `gorm:"->;-:migration"`
	BuildSource        json.RawMessage `gorm:"type:jsonb"`

	CatalogVersion      string
	CatalogDigest       string
	CatalogReleaseID    *int64
	SystemBundleID      *int64
	SystemSource        bool
	ID                  int64 `gorm:"primaryKey;autoIncrement:false"`
	Slug                string
	Name                string
	Summary             string
	Stopped             bool
	CurrentDeploymentID *int64
	CreatedBy           int64
	Version             int
	CreatedAt           time.Time
	UpdatedAt           time.Time
}

func (SubApp) TableName() string { return "omw_sub_app" }

// FromMarket distinguishes managed installations from manual uploads, including unbuilt system projects.
func (app SubApp) FromMarket() bool {
	return app.SystemSource || app.CatalogReleaseID != nil
}

// SubAppRelease is an immutable uploaded package.
type SubAppRelease struct {
	Provenance             json.RawMessage `gorm:"type:jsonb"`
	ID                     int64           `gorm:"primaryKey;autoIncrement:false"`
	AppID                  int64
	Number                 int
	Version                string
	Digest                 string
	WebDigest              string
	subapp_domain.ImagePin `gorm:"embedded"`
	SizeBytes              int64
	FileCount              int
	Manifest               json.RawMessage `gorm:"type:jsonb"`
	Source                 string
	CreatedBy              int64
	CreatedAt              time.Time
}

func (SubAppRelease) TableName() string { return "omw_sub_app_release" }

// SubAppConfig is an immutable configuration version.
type SubAppConfig struct {
	Scopes    json.RawMessage `gorm:"type:jsonb"`
	ReleaseID int64
	ID        int64 `gorm:"primaryKey;autoIncrement:false"`
	AppID     int64
	Number    int
	Env       json.RawMessage `gorm:"type:jsonb"`
	Secrets   []byte
	Egress    json.RawMessage `gorm:"type:jsonb"`
	Resources json.RawMessage `gorm:"type:jsonb"`
	Uses      json.RawMessage `gorm:"type:jsonb"`
	CreatedBy int64
	CreatedAt time.Time
}

func (SubAppConfig) TableName() string { return "omw_sub_app_config" }

// SubAppDeployment pairs a release with a config version.
type SubAppDeployment struct {
	PermissionConfigID   *int64
	BlocksWrites         bool
	CredentialGeneration int64 `gorm:"default:1"`
	PreviousDeploymentID *int64
	DesiredRouteVersion  string
	Phase                string
	Recovery             string
	ID                   int64 `gorm:"primaryKey;autoIncrement:false"`
	AppID                int64
	Number               int
	ReleaseID            int64
	ConfigID             int64
	Status               string
	Trigger              string
	RollbackOf           *int64
	Steps                json.RawMessage `gorm:"type:jsonb"`
	Error                string
	DeployedBy           int64
	CreatedAt            time.Time
	FinishedAt           *time.Time
}

func (SubAppDeployment) TableName() string { return "omw_sub_app_deployment" }

// SubAppHealthCheck is one health check result.
type SubAppHealthCheck struct {
	ID        int64 `gorm:"primaryKey;autoIncrement:false"`
	AppID     int64
	OK        bool `gorm:"column:ok"`
	LatencyMs int
	Detail    string
	CheckedAt time.Time
}

func (SubAppHealthCheck) TableName() string { return "omw_sub_app_health_check" }

// SubAppEvent is one entry of an app's event log.
type SubAppEvent struct {
	ID        int64 `gorm:"primaryKey;autoIncrement:false"`
	AppID     int64
	Kind      string
	Level     string
	Message   string
	CreatedAt time.Time
}

func (SubAppEvent) TableName() string { return "omw_sub_app_event" }

// SubAppTraffic is one hour of gateway counters for an app.
type SubAppTraffic struct {
	AppID        int64     `gorm:"primaryKey"`
	Bucket       time.Time `gorm:"primaryKey"`
	Requests     int64
	ClientErrors int64
	ServerErrors int64
	LatencyMsSum int64
	LatencyMsMax int
}

func (SubAppTraffic) TableName() string { return "omw_sub_app_traffic" }

// SubAppStats are the per-app figures on the apps page.
type SubAppStats struct {
	AppID            int64
	LiveRelease      int
	LiveVersion      string
	LatestVersion    string
	LiveConfig       int
	LatestRelease    int
	ChecksTotal      int64
	ChecksOK         int64
	LastCheckOK      *bool
	LastCheckedAt    *time.Time
	LastCheckDetail  string
	Requests24h      int64
	LastNumber       *int
	LastStatus       *string
	LastDeployedAt   *time.Time
	LastPhase        string
	ActiveBuildPhase string
}

// SubAppLive is everything the gateway and the health loop need about a live app.
type SubAppLive struct {
	App        SubApp
	Deployment SubAppDeployment
	Release    SubAppRelease
	Config     SubAppConfig
}

// SubAppSession is the browser session an app subdomain cookie points to.
type SubAppSession struct {
	SessionDigest string `json:"sessionDigest"`
	UserID        int64  `json:"userId"`
	AppID         int64  `json:"appId"`
	Version       int    `json:"version"`
}

const (
	subAppCodeKey    = "omw:subapp:code:"
	subAppSessionKey = "omw:subapp:session:"
)

// SubAppRepository stores sub-apps, their versions, history and gateway sessions.
type SubAppRepository struct{ *Store }

// subAppError maps storage errors to domain errors.
func subAppError(err error) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return subapp_domain.ErrNotFound
	}
	var pgError *pgconn.PgError
	if errors.As(err, &pgError) && pgError.Code == "23505" {
		return subapp_domain.ErrConflict
	}
	return err
}

// Write runs fn in one transaction.
func (r *SubAppRepository) Write(ctx context.Context, fn func(*Store) error) error {
	return subAppError(r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(New(tx, r.rdb))
	}))
}

// appDisplay includes the release source to identify workspace builds predating saved bindings. Before first publication,
// use the installed package or the latest upload without exposing a pending upgrade.
func (r *SubAppRepository) appDisplay(ctx context.Context) *gorm.DB {
	return r.db.WithContext(ctx).Table("omw_sub_app a").
		Select("a.*, r.source AS display_source, r.id AS display_release_id, r.version AS display_version, r.digest AS display_digest, r.manifest->>'icon' AS icon, r.manifest->>'description' AS release_description").
		Joins("LEFT JOIN omw_sub_app_deployment d ON d.id = a.current_deployment_id").
		Joins(`LEFT JOIN omw_sub_app_release r ON r.id = COALESCE(d.release_id, a.catalog_release_id,
   (SELECT id FROM omw_sub_app_release WHERE app_id = a.id ORDER BY number DESC LIMIT 1))`)
}

// Apps lists apps and their release metadata, newest first.
func (r *SubAppRepository) Apps(ctx context.Context) ([]SubApp, error) {
	records := make([]SubApp, 0)
	return records, subAppError(r.appDisplay(ctx).Order("a.created_at DESC, a.id DESC").Find(&records).Error)
}

// App reads one app with its release metadata.
func (r *SubAppRepository) App(ctx context.Context, id int64) (SubApp, error) {
	var record SubApp
	return record, subAppError(r.appDisplay(ctx).Where("a.id = ?", id).Take(&record).Error)
}

// LockApp reads one app FOR UPDATE; callers serialize deployments and numbering on it.
func (r *SubAppRepository) LockApp(ctx context.Context, id int64) (SubApp, error) {
	var record SubApp
	err := r.db.WithContext(ctx).Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", id).Take(&record).Error
	return record, subAppError(err)
}

// CreateApp inserts an app; a taken slug returns ErrConflict.
func (r *SubAppRepository) CreateApp(ctx context.Context, record *SubApp) error {
	return subAppError(r.db.WithContext(ctx).Create(record).Error)
}

// UpdateApp writes an app only if its version is unchanged, then bumps the version.
func (r *SubAppRepository) UpdateApp(ctx context.Context, record *SubApp) error {
	expected := record.Version
	record.Version++
	result := r.db.WithContext(ctx).Model(record).Where("version = ?", expected).Select("*").Omit("created_at").Updates(record)
	if result.Error != nil || result.RowsAffected != 1 {
		record.Version = expected
		if result.Error != nil {
			return subAppError(result.Error)
		}
		return subapp_domain.ErrConflict
	}
	return nil
}

// DeleteApp removes an app; its releases, configs and history cascade.
func (r *SubAppRepository) DeleteApp(ctx context.Context, id int64) error {
	return subAppError(r.db.WithContext(ctx).Delete(&SubApp{}, id).Error)
}

// Stats reads the unique active build and counts a full day of probes. Only probes after the latest deployment or control event determine current status.
func (r *SubAppRepository) Stats(ctx context.Context, now time.Time) (map[int64]SubAppStats, error) {
	rows := make([]SubAppStats, 0)
	err := r.db.WithContext(ctx).Raw(`
SELECT a.id AS app_id,
       COALESCE(lr.number, 0) AS live_release,
       COALESCE(lc.number, 0) AS live_config,
       COALESCE(lr.version, '') AS live_version,
       COALESCE(latest.number, 0) AS latest_release, COALESCE(latest.version, '') AS latest_version,
       (SELECT COUNT(*) FROM omw_sub_app_health_check WHERE app_id = a.id AND checked_at >= ?) AS checks_total,
       (SELECT COUNT(*) FROM omw_sub_app_health_check WHERE app_id = a.id AND checked_at >= ? AND ok) AS checks_ok,
       probe.ok AS last_check_ok, probe.checked_at AS last_checked_at, COALESCE(probe.detail, '') AS last_check_detail,
       COALESCE((SELECT SUM(requests) FROM omw_sub_app_traffic WHERE app_id = a.id AND bucket >= ?), 0) AS requests24h,
       ld.number AS last_number, ld.status AS last_status, ld.created_at AS last_deployed_at,
       ld.phase AS last_phase, job.phase AS active_build_phase
FROM omw_sub_app a
LEFT JOIN omw_sub_app_build job ON job.app_id = a.id AND job.finished_at IS NULL
LEFT JOIN omw_sub_app_deployment cur ON cur.id = a.current_deployment_id
LEFT JOIN omw_sub_app_release lr ON lr.id = cur.release_id
LEFT JOIN LATERAL (
  SELECT number, version FROM omw_sub_app_release WHERE app_id = a.id ORDER BY number DESC LIMIT 1
) latest ON true
LEFT JOIN omw_sub_app_config lc ON lc.id = COALESCE(cur.permission_config_id,cur.config_id)
LEFT JOIN LATERAL (
  SELECT ok, checked_at, detail FROM omw_sub_app_health_check
  WHERE app_id = a.id AND checked_at >= GREATEST(cur.finished_at,
    (SELECT MAX(created_at) FROM omw_sub_app_event WHERE app_id = a.id AND kind = ?))
  ORDER BY checked_at DESC LIMIT 1
) probe ON true
LEFT JOIN LATERAL (
  SELECT number, status, phase, created_at FROM omw_sub_app_deployment WHERE app_id = a.id ORDER BY number DESC LIMIT 1
) ld ON true`, now.Add(-24*time.Hour), now.Add(-24*time.Hour), now.Truncate(time.Hour).Add(-23*time.Hour), subapp_domain.EventControl).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	stats := make(map[int64]SubAppStats, len(rows))
	for _, row := range rows {
		stats[row.AppID] = row
	}
	return stats, nil
}

// Releases lists an app's releases, newest first.
func (r *SubAppRepository) Releases(ctx context.Context, appID int64) ([]SubAppRelease, error) {
	records := make([]SubAppRelease, 0)
	return records, subAppError(r.db.WithContext(ctx).Where("app_id = ?", appID).Order("number DESC").Find(&records).Error)
}

// Release reads one release of an app.
func (r *SubAppRepository) Release(ctx context.Context, appID, id int64) (SubAppRelease, error) {
	var record SubAppRelease
	return record, subAppError(r.db.WithContext(ctx).Where("app_id = ? AND id = ?", appID, id).Take(&record).Error)
}

// ReleaseByDigest finds a release of an app with the same content, if any.
func (r *SubAppRepository) ReleaseByDigest(ctx context.Context, appID int64, digest string) (SubAppRelease, error) {
	var record SubAppRelease
	return record, subAppError(r.db.WithContext(ctx).Where("app_id = ? AND digest = ?", appID, digest).Take(&record).Error)
}

// NextReleaseVersion suggests the patch after the highest registered version, even after a rollback.
func (r *SubAppRepository) NextReleaseVersion(ctx context.Context, appID int64) (string, error) {
	var highest struct{ Major, Minor, Patch int }
	// Compare numeric components so v1.10.0 sorts after v1.9.0.
	result := r.db.WithContext(ctx).Raw(`SELECT parts[1] AS major, parts[2] AS minor, parts[3] AS patch
 FROM (SELECT string_to_array(substr(version, 2), '.')::bigint[] AS parts
       FROM omw_sub_app_release WHERE app_id = ?) versions
 ORDER BY parts DESC LIMIT 1`, appID).Scan(&highest)
	if result.Error != nil {
		return "", result.Error
	}
	if result.RowsAffected == 0 {
		return "v1.0.0", nil
	}
	// Carry at the nine-digit input limit. At the absolute maximum only a manual choice is possible.
	parts := [3]int{highest.Major, highest.Minor, highest.Patch}
	for i := len(parts) - 1; i >= 0; i-- {
		if parts[i] < 999999999 {
			parts[i]++
			return fmt.Sprintf("v%d.%d.%d", parts[0], parts[1], parts[2]), nil
		}
		parts[i] = 0
	}
	return "", nil
}

// CheckReleaseVersion checks a label before building and again under the registration lock.
func (r *SubAppRepository) CheckReleaseVersion(ctx context.Context, appID int64, version string) error {
	var taken bool
	if err := r.db.WithContext(ctx).Raw("SELECT EXISTS(SELECT 1 FROM omw_sub_app_release WHERE app_id = ? AND version = ?)", appID, version).Scan(&taken).Error; err != nil {
		return err
	}
	if taken {
		return subapp_domain.ErrVersionTaken
	}
	return nil
}

// NextNumber returns the next per-app number in one of the numbered tables; call it under LockApp.
func (r *SubAppRepository) NextNumber(ctx context.Context, table string, appID int64) (int, error) {
	var next int
	err := r.db.WithContext(ctx).Table(table).Where("app_id = ?", appID).Select("COALESCE(MAX(number), 0) + 1").Scan(&next).Error
	return next, err
}

// CreateRelease inserts a release.
func (r *SubAppRepository) CreateRelease(ctx context.Context, record *SubAppRelease) error {
	return subAppError(r.db.WithContext(ctx).Create(record).Error)
}

// Configs lists an app's configuration versions, newest first.
func (r *SubAppRepository) Configs(ctx context.Context, appID int64) ([]SubAppConfig, error) {
	records := make([]SubAppConfig, 0)
	return records, subAppError(r.db.WithContext(ctx).Where("app_id = ?", appID).Order("number DESC").Find(&records).Error)
}

// Config reads one configuration version.
func (r *SubAppRepository) Config(ctx context.Context, id int64) (SubAppConfig, error) {
	var record SubAppConfig
	return record, subAppError(r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error)
}

// LatestConfig reads the newest configuration version of an app.
func (r *SubAppRepository) LatestConfig(ctx context.Context, appID int64) (SubAppConfig, error) {
	var record SubAppConfig
	return record, subAppError(r.db.WithContext(ctx).Where("app_id = ?", appID).Order("number DESC").Take(&record).Error)
}

// CreateConfig inserts a configuration version.
func (r *SubAppRepository) CreateConfig(ctx context.Context, record *SubAppConfig) error {
	return subAppError(r.db.WithContext(ctx).Create(record).Error)
}

// Deployments lists an app's deployments, newest first.
func (r *SubAppRepository) Deployments(ctx context.Context, appID int64, limit int) ([]SubAppDeployment, error) {
	records := make([]SubAppDeployment, 0)
	return records, subAppError(r.db.WithContext(ctx).Where("app_id = ?", appID).Order("number DESC").Limit(limit).Find(&records).Error)
}

// EffectiveConfigID resolves the latest permission revision while retaining the original launch binding.
func (d SubAppDeployment) EffectiveConfigID() int64 {
	if d.PermissionConfigID != nil {
		return *d.PermissionConfigID
	}
	return d.ConfigID
}

// SetPermissions changes the active policy without changing the runtime's config ID or credentials.
func (r *SubAppRepository) SetPermissions(ctx context.Context, appID, deploymentID, baseID, configID int64) error {
	result := r.db.WithContext(ctx).Model(&SubAppDeployment{}).Where("app_id=? AND id=? AND status=? AND COALESCE(permission_config_id,config_id)=?", appID, deploymentID, subapp_domain.DeploymentLive, baseID).Update("permission_config_id", configID)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return subapp_domain.ErrConflict
	}
	return nil
}

// Deployment reads one deployment of an app.
func (r *SubAppRepository) Deployment(ctx context.Context, appID, id int64) (SubAppDeployment, error) {
	var record SubAppDeployment
	return record, subAppError(r.db.WithContext(ctx).Where("app_id = ? AND id = ?", appID, id).Take(&record).Error)
}

// CreateDeployment inserts a deployment.
func (r *SubAppRepository) CreateDeployment(ctx context.Context, record *SubAppDeployment) error {
	return subAppError(r.db.WithContext(ctx).Create(record).Error)
}

// SaveDeployment advances only an outstanding candidate. A late writer cannot resurrect a retired deployment.
func (r *SubAppRepository) SaveDeployment(ctx context.Context, record *SubAppDeployment) error {
	query := r.db.WithContext(ctx).Model(record).
		Where("app_id = ? AND release_id = ? AND config_id = ? AND credential_generation = ? AND status = ?",
			record.AppID, record.ReleaseID, record.ConfigID, record.CredentialGeneration, subapp_domain.DeploymentRunning)
	// Promotion already moved the pointer under the app lock. An uncertain failure must
	// leave the handoff pending if the pointer changed, so recovery can investigate.
	if record.Status != subapp_domain.DeploymentLive {
		query = query.Where(`EXISTS (SELECT 1 FROM omw_sub_app a WHERE a.id=omw_sub_app_deployment.app_id
			AND a.current_deployment_id IS NOT DISTINCT FROM omw_sub_app_deployment.previous_deployment_id)`)
	}
	if record.Status != subapp_domain.DeploymentRunning {
		record.BlocksWrites = false
	}
	result := query.Select("desired_route_version", "status", "steps", "error", "finished_at", "phase", "recovery", "blocks_writes").Updates(record)
	if result.Error != nil {
		return subAppError(result.Error)
	}
	if result.RowsAffected != 1 {
		return subapp_domain.ErrConflict
	}
	return nil
}

// ExpiredDeployments finds interrupted attempts even for apps that receive no further requests.
func (r *SubAppRepository) ExpiredDeployments(ctx context.Context, before time.Time) ([]SubAppDeployment, error) {
	var rows []SubAppDeployment
	err := r.db.WithContext(ctx).Where("status = ? AND created_at < ?", subapp_domain.DeploymentRunning, before).Find(&rows).Error
	return rows, err
}

// BindInstance retires a previous launch and records the verified Docker ID without adopting a foreign instance.
func (r *SubAppRepository) BindInstance(ctx context.Context, live SubAppLive, id string) error {
	d := live.Deployment
	if err := r.db.WithContext(ctx).Exec(`UPDATE omw_sub_app_instance SET removed_at=now() WHERE deployment_id=? AND removed_at IS NULL AND (container_id<>? OR credential_generation<>?)`, d.ID, id, d.CredentialGeneration).Error; err != nil {
		return err
	}
	if id == "" {
		return nil
	}
	var count int64
	if err := r.db.WithContext(ctx).Table("omw_sub_app_instance").Where("deployment_id=? AND container_id=? AND removed_at IS NULL AND release_id=? AND config_id=? AND credential_generation=?", d.ID, id, d.ReleaseID, d.ConfigID, d.CredentialGeneration).Count(&count).Error; err != nil {
		return err
	}
	if count == 1 {
		return nil
	}
	return r.TrackInstance(ctx, id, live, time.Now())
}

// TrackInstance binds the immutable Docker ID to the exact inputs used at launch.
// Rediscovery must prove this binding, never recreate it from a container label.
func (r *SubAppRepository) TrackInstance(ctx context.Context, id string, live SubAppLive, started time.Time) error {
	d := live.Deployment
	return subAppError(r.db.WithContext(ctx).Exec(`INSERT INTO omw_sub_app_instance
		(container_id,deployment_id,component,started_at,release_id,config_id,credential_generation)
		VALUES(?,?,?,?,?,?,?)`, id, d.ID, subapp_domain.ComponentContainer, started, live.Release.ID, d.ConfigID, d.CredentialGeneration).Error)
}

// writer selects a live release and configuration from the same enabled installation.
// A durable handoff blocks even a freshly restarted API process.
func (r *SubAppRepository) writer(ctx context.Context, appID, deploymentID int64) *gorm.DB {
	return r.db.WithContext(ctx).Table("omw_sub_app a").
		Joins("JOIN omw_sub_app_deployment d ON d.id=a.current_deployment_id AND d.app_id=a.id").
		Joins("JOIN omw_sub_app_config c ON c.id=d.config_id AND c.app_id=a.id").
		Joins("JOIN omw_sub_app_release v ON v.id=d.release_id AND v.app_id=a.id").
		Where("a.id=? AND NOT a.stopped AND d.id=? AND d.status=?", appID, deploymentID, subapp_domain.DeploymentLive).
		Where(`NOT EXISTS (SELECT 1 FROM omw_sub_app_deployment p WHERE p.app_id=a.id AND p.status=? AND p.blocks_writes)`, subapp_domain.DeploymentRunning)
}

// activeWriter matches an exact launch snapshot.
func (r *SubAppRepository) activeWriter(ctx context.Context, appID, deploymentID int64, containerID string) *gorm.DB {
	return r.writer(ctx, appID, deploymentID).Joins(`JOIN omw_sub_app_instance i ON i.deployment_id=d.id AND i.release_id=d.release_id
			AND i.config_id=d.config_id AND i.credential_generation=d.credential_generation`).
		Where("i.container_id=? AND i.removed_at IS NULL AND i.component=?", containerID, subapp_domain.ComponentContainer)
}

// OwnsLiveInstance validates an active writer. Direct routing and retirement also require
// that no candidate still depends on this instance for rollback.
func (r *SubAppRepository) OwnsLiveInstance(ctx context.Context, appID, deploymentID int64, containerID string, requireIdlePipeline bool) (bool, error) {
	query := r.activeWriter(ctx, appID, deploymentID, containerID)
	if requireIdlePipeline {
		query = query.Where("NOT EXISTS (SELECT 1 FROM omw_sub_app_deployment p WHERE p.app_id=a.id AND p.status=?)", subapp_domain.DeploymentRunning)
	}
	var count int64
	err := query.Count(&count).Error
	return count == 1, err
}

// RetireInstance keeps the history after Docker confirms removal.
func (r *SubAppRepository) RetireInstance(ctx context.Context, id string) error {
	return r.db.WithContext(ctx).Table("omw_sub_app_instance").Where("container_id = ? AND removed_at IS NULL", id).Update("removed_at", time.Now()).Error
}

// SupersedeLive revokes the retiring writer in the same transaction that moves the live pointer.
func (r *SubAppRepository) SupersedeLive(ctx context.Context, appID, keep int64) error {
	return r.db.WithContext(ctx).Model(&SubAppDeployment{}).
		Where("app_id = ? AND status = ? AND id <> ?", appID, subapp_domain.DeploymentLive, keep).
		Updates(map[string]any{"status": subapp_domain.DeploymentSuperseded,
			"credential_generation": gorm.Expr("credential_generation + 1")}).Error
}

// Live reads the live release and config of every deployed app, or of one app when appID > 0.
// Live reads each active deployment with its effective immutable configuration.
func (r *SubAppRepository) Live(ctx context.Context, appID int64) ([]SubAppLive, error) {
	apps := make([]SubApp, 0)
	query := r.db.WithContext(ctx).Where("current_deployment_id IS NOT NULL")
	if appID > 0 {
		query = query.Where("id = ?", appID)
	}
	if err := query.Find(&apps).Error; err != nil {
		return nil, err
	}
	result := make([]SubAppLive, 0, len(apps))
	for _, app := range apps {
		item := SubAppLive{App: app}
		db := r.db.WithContext(ctx)
		if err := db.Where("id = ? AND app_id = ? AND status = ?", *app.CurrentDeploymentID, app.ID, subapp_domain.DeploymentLive).Take(&item.Deployment).Error; err != nil {
			return nil, subAppError(err)
		}
		if err := db.Where("id = ? AND app_id = ?", item.Deployment.ReleaseID, app.ID).Take(&item.Release).Error; err != nil {
			return nil, subAppError(err)
		}
		if err := db.Where("id = ? AND app_id = ?", item.Deployment.EffectiveConfigID(), app.ID).Take(&item.Config).Error; err != nil {
			return nil, subAppError(err)
		}
		result = append(result, item)
	}
	return result, nil
}

// AppBySlug reads one app by its subdomain label.
func (r *SubAppRepository) AppBySlug(ctx context.Context, slug string) (SubApp, error) {
	var record SubApp
	return record, subAppError(r.db.WithContext(ctx).Where("slug = ?", slug).Take(&record).Error)
}

// HealthChecks lists an app's most recent checks, newest first.
func (r *SubAppRepository) HealthChecks(ctx context.Context, appID int64, limit int) ([]SubAppHealthCheck, error) {
	records := make([]SubAppHealthCheck, 0)
	return records, r.db.WithContext(ctx).Where("app_id = ?", appID).Order("checked_at DESC").Limit(limit).Find(&records).Error
}

// SubAppHealthHour counts probes in one hour relative to the start of the monitoring window.
type SubAppHealthHour struct {
	AppID  int64
	Hour   int
	Total  int64
	Passed int64
}

// HealthHours aggregates all apps in a single scan, omitting hours without observations.
func (r *SubAppRepository) HealthHours(ctx context.Context, now time.Time) ([]SubAppHealthHour, error) {
	since := now.Add(-24 * time.Hour)
	var rows []SubAppHealthHour
	err := r.db.WithContext(ctx).Model(&SubAppHealthCheck{}).
		Select(`app_id, FLOOR(EXTRACT(EPOCH FROM (checked_at - ?::timestamptz)) / 3600)::int AS hour,
          COUNT(*) AS total, COUNT(*) FILTER (WHERE ok) AS passed`, since).
		Where("checked_at >= ? AND checked_at < ?", since, now).
		Group("app_id, 2").Scan(&rows).Error
	return rows, err
}

// HealthRatio counts checks and passing checks since a time.
func (r *SubAppRepository) HealthRatio(ctx context.Context, appID int64, since time.Time) (total, ok int64, err error) {
	var row struct{ Total, OK int64 }
	err = r.db.WithContext(ctx).Model(&SubAppHealthCheck{}).Where("app_id = ? AND checked_at >= ?", appID, since).
		Select("COUNT(*) AS total, COUNT(*) FILTER (WHERE ok) AS ok").Scan(&row).Error
	return row.Total, row.OK, err
}

// AddHealthCheck inserts a check result.
func (r *SubAppRepository) AddHealthCheck(ctx context.Context, record *SubAppHealthCheck) error {
	return r.db.WithContext(ctx).Create(record).Error
}

// PruneHealthChecks deletes checks older than a time.
func (r *SubAppRepository) PruneHealthChecks(ctx context.Context, before time.Time) error {
	return r.db.WithContext(ctx).Where("checked_at < ?", before).Delete(&SubAppHealthCheck{}).Error
}

// Events lists an app's events, newest first, optionally of one kind.
func (r *SubAppRepository) Events(ctx context.Context, appID int64, kind string, limit int) ([]SubAppEvent, error) {
	records := make([]SubAppEvent, 0)
	query := r.db.WithContext(ctx).Where("app_id = ?", appID)
	if kind != "" {
		query = query.Where("kind = ?", kind)
	}
	return records, query.Order("created_at DESC, id DESC").Limit(limit).Find(&records).Error
}

// AddEvent inserts an event.
func (r *SubAppRepository) AddEvent(ctx context.Context, record *SubAppEvent) error {
	return r.db.WithContext(ctx).Create(record).Error
}

// AddTraffic adds gateway counters to their hourly buckets.
func (r *SubAppRepository) AddTraffic(ctx context.Context, rows []SubAppTraffic) error {
	if len(rows) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "app_id"}, {Name: "bucket"}},
		DoUpdates: clause.Assignments(map[string]any{
			"requests":       gorm.Expr("omw_sub_app_traffic.requests + EXCLUDED.requests"),
			"client_errors":  gorm.Expr("omw_sub_app_traffic.client_errors + EXCLUDED.client_errors"),
			"server_errors":  gorm.Expr("omw_sub_app_traffic.server_errors + EXCLUDED.server_errors"),
			"latency_ms_sum": gorm.Expr("omw_sub_app_traffic.latency_ms_sum + EXCLUDED.latency_ms_sum"),
			"latency_ms_max": gorm.Expr("GREATEST(omw_sub_app_traffic.latency_ms_max, EXCLUDED.latency_ms_max)"),
		}),
	}).Create(&rows).Error
}

// Traffic lists an app's hourly buckets since a time, oldest first.
func (r *SubAppRepository) Traffic(ctx context.Context, appID int64, since time.Time) ([]SubAppTraffic, error) {
	records := make([]SubAppTraffic, 0)
	return records, r.db.WithContext(ctx).Where("app_id = ? AND bucket >= ?", appID, since).Order("bucket").Find(&records).Error
}

// SaveAuthCode stores a one-time handshake code.
func (r *SubAppRepository) SaveAuthCode(ctx context.Context, code string, session SubAppSession, ttl time.Duration) error {
	payload, err := json.Marshal(session)
	if err != nil {
		return err
	}
	return r.rdb.Set(ctx, subAppCodeKey+code, payload, ttl).Err()
}

// TakeAuthCode reads and deletes a handshake code so it works only once.
func (r *SubAppRepository) TakeAuthCode(ctx context.Context, code string) (SubAppSession, error) {
	return r.readSession(r.rdb.GetDel(ctx, subAppCodeKey+code))
}

// SaveAppSession stores an app subdomain session under the digest of its cookie.
func (r *SubAppRepository) SaveAppSession(ctx context.Context, digest string, session SubAppSession, ttl time.Duration) error {
	payload, err := json.Marshal(session)
	if err != nil {
		return err
	}
	return r.rdb.Set(ctx, subAppSessionKey+digest, payload, ttl).Err()
}

// AppSession reads an app subdomain session.
func (r *SubAppRepository) AppSession(ctx context.Context, digest string) (SubAppSession, error) {
	return r.readSession(r.rdb.Get(ctx, subAppSessionKey+digest))
}

// readSession decodes a stored session; a missing key is ErrCodeExpired.
func (r *SubAppRepository) readSession(cmd *redis.StringCmd) (SubAppSession, error) {
	var session SubAppSession
	raw, err := cmd.Bytes()
	if errors.Is(err, redis.Nil) {
		return session, subapp_domain.ErrCodeExpired
	}
	if err != nil {
		return session, err
	}
	return session, json.Unmarshal(raw, &session)
}

// ServingManifest checks host, installation, current pointer and serving status in a single database snapshot.
func (r *SubAppRepository) ServingManifest(ctx context.Context, slug string, appID, deploymentID int64) (subapp_domain.Manifest, error) {
	var m subapp_domain.Manifest
	var record struct{ Manifest json.RawMessage }
	result := r.db.WithContext(ctx).Raw(`SELECT r.manifest FROM omw_sub_app a
 JOIN omw_sub_app_deployment d ON d.id=a.current_deployment_id AND d.app_id=a.id
 JOIN omw_sub_app_release r ON r.id=d.release_id AND r.app_id=a.id
 WHERE a.id=? AND a.slug=? AND NOT a.stopped AND d.id=? AND d.status=?`, appID, slug, deploymentID, subapp_domain.DeploymentLive).Scan(&record)
	if result.Error != nil {
		return m, result.Error
	}
	if result.RowsAffected == 0 {
		return m, subapp_domain.ErrNotDeployed
	}
	return subapp_domain.ParseManifest(record.Manifest)
}

// RevokeDeployment invalidates all previous credentials in the same transaction that stops the application.
func (r *SubAppRepository) RevokeDeployment(ctx context.Context, appID, deploymentID int64) error {
	result := r.db.WithContext(ctx).Model(&SubAppDeployment{}).
		Where("id = ? AND app_id = ? AND status = ?", deploymentID, appID, subapp_domain.DeploymentLive).
		UpdateColumn("credential_generation", gorm.Expr("credential_generation + 1"))
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return subapp_domain.ErrConflict
	}
	return nil
}

// RouteBinding identifies the installation and deployment that must answer at a host.
type RouteBinding struct {
	InstanceID   string `json:"instanceId,omitempty"`
	Wake         bool   `json:"wake,omitempty"`
	AppID        int64  `json:"appId"`
	DeploymentID int64  `json:"deploymentId"`
}

// RouteAttempt contains the last confirmed bindings and all hosts affected since that confirmation.
type RouteAttempt struct {
	Node     string
	ID       string
	Verified map[string]RouteBinding
	Scope    map[string]RouteBinding
}

// BeginRoutes saves intent before publishing. Retain even unconfirmed hosts across crashes so a
// subsequent empty plan has to prove that the listener actually stopped serving them.
func (r *SubAppRepository) BeginRoutes(ctx context.Context, node, id string, desired map[string]RouteBinding) (RouteAttempt, error) {
	attempt := RouteAttempt{Node: node, ID: id}
	payload, err := json.Marshal(desired)
	if err != nil {
		return attempt, err
	}
	var verified, scope []byte
	err = r.db.WithContext(ctx).Raw(`INSERT INTO omw_sub_app_route AS current
		(node, attempt, desired, probe_scope, started_at) VALUES (?, ?, ?::jsonb, ?::jsonb, now())
		ON CONFLICT (node) DO UPDATE SET attempt = excluded.attempt, desired = excluded.desired,
			probe_scope = current.probe_scope || excluded.probe_scope, started_at = now(),
			settled_at = NULL, recovered = NULL
		RETURNING verified, probe_scope`, node, id, string(payload), string(payload)).Row().Scan(&verified, &scope)
	if err != nil {
		return attempt, err
	}
	if err := json.Unmarshal(verified, &attempt.Verified); err != nil {
		return attempt, err
	}
	if err := json.Unmarshal(scope, &attempt.Scope); err != nil {
		return attempt, err
	}
	return attempt, nil
}

// RouteProof is the listener state actually observed, which can differ from the requested plan on recovery.
type RouteProof struct {
	Bindings  map[string]RouteBinding
	Version   string
	Recovered bool
}

// ConfirmRoutes stores only a probed graph. A late writer cannot settle a newer attempt on the same node.
func (r *SubAppRepository) ConfirmRoutes(ctx context.Context, attempt RouteAttempt, proof RouteProof) error {
	plan, err := json.Marshal(proof.Bindings)
	if err != nil {
		return err
	}
	result := r.db.WithContext(ctx).Exec(`UPDATE omw_sub_app_route SET verified = ?::jsonb, probe_scope = ?::jsonb,
		route_version = ?, verified_at = now(), settled_at = now(), recovered = ?
		WHERE node = ? AND attempt = ? AND settled_at IS NULL`, string(plan), string(plan), proof.Version, proof.Recovered, attempt.Node, attempt.ID)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return subapp_domain.ErrConflict
	}
	return nil
}
