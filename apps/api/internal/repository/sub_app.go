package repository

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	redis "github.com/redis/go-redis/v9"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

// SubApp is one app served by the gateway.
type SubApp struct {
	ID                  int64 `gorm:"primaryKey;autoIncrement:false"`
	Slug                string
	Name                string
	Summary             string
	Runtime             string
	Stopped             bool
	CurrentDeploymentID *int64
	DataDeploymentID    *int64
	CreatedBy           int64
	Version             int
	CreatedAt           time.Time
	UpdatedAt           time.Time
}

func (SubApp) TableName() string { return "omw_sub_app" }

// SubAppRelease is an immutable uploaded package.
type SubAppRelease struct {
	ID                     int64 `gorm:"primaryKey;autoIncrement:false"`
	AppID                  int64
	Number                 int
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
	ID        int64 `gorm:"primaryKey;autoIncrement:false"`
	AppID     int64
	Number    int
	Env       json.RawMessage `gorm:"type:jsonb"`
	Secrets   []byte
	Storage   json.RawMessage `gorm:"type:jsonb"`
	Egress    json.RawMessage `gorm:"type:jsonb"`
	Resources json.RawMessage `gorm:"type:jsonb"`
	Actions   json.RawMessage `gorm:"type:jsonb"`
	CreatedBy int64
	CreatedAt time.Time
}

func (SubAppConfig) TableName() string { return "omw_sub_app_config" }

// SubAppDeployment pairs a release with a config version.
type SubAppDeployment struct {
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
	AppID          int64
	LiveRelease    int
	LiveConfig     int
	LatestRelease  int
	ChecksTotal    int64
	ChecksOK       int64
	LastCheckOK    *bool
	Requests24h    int64
	LastNumber     *int
	LastStatus     *string
	LastDeployedAt *time.Time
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

// Apps lists apps, newest first.
func (r *SubAppRepository) Apps(ctx context.Context) ([]SubApp, error) {
	records := make([]SubApp, 0)
	return records, subAppError(r.db.WithContext(ctx).Order("created_at DESC, id DESC").Find(&records).Error)
}

// App reads one app.
func (r *SubAppRepository) App(ctx context.Context, id int64) (SubApp, error) {
	var record SubApp
	return record, subAppError(r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error)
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

// Stats computes the apps-page figures for all apps in one query each.
func (r *SubAppRepository) Stats(ctx context.Context, now time.Time) (map[int64]SubAppStats, error) {
	rows := make([]SubAppStats, 0)
	err := r.db.WithContext(ctx).Raw(`
SELECT a.id AS app_id,
       COALESCE(lr.number, 0) AS live_release,
       COALESCE(lc.number, 0) AS live_config,
       COALESCE((SELECT MAX(number) FROM omw_sub_app_release WHERE app_id = a.id), 0) AS latest_release,
       (SELECT COUNT(*) FROM omw_sub_app_health_check WHERE app_id = a.id AND checked_at >= ?) AS checks_total,
       (SELECT COUNT(*) FROM omw_sub_app_health_check WHERE app_id = a.id AND checked_at >= ? AND ok) AS checks_ok,
       (SELECT ok FROM omw_sub_app_health_check WHERE app_id = a.id ORDER BY checked_at DESC LIMIT 1) AS last_check_ok,
       COALESCE((SELECT SUM(requests) FROM omw_sub_app_traffic WHERE app_id = a.id AND bucket >= ?), 0) AS requests24h,
       ld.number AS last_number, ld.status AS last_status, ld.created_at AS last_deployed_at
FROM omw_sub_app a
LEFT JOIN omw_sub_app_deployment cur ON cur.id = a.current_deployment_id
LEFT JOIN omw_sub_app_release lr ON lr.id = cur.release_id
LEFT JOIN omw_sub_app_config lc ON lc.id = cur.config_id
LEFT JOIN LATERAL (
  SELECT number, status, created_at FROM omw_sub_app_deployment WHERE app_id = a.id ORDER BY number DESC LIMIT 1
) ld ON true`, now.Add(-7*24*time.Hour), now.Add(-7*24*time.Hour), now.Add(-24*time.Hour)).Scan(&rows).Error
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
	result := r.db.WithContext(ctx).Model(record).Where("status = ?", subapp_domain.DeploymentRunning).
		Select("status", "steps", "error", "finished_at", "phase", "recovery").Updates(record)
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

// TrackInstance records a newly started or rediscovered deployment container.
func (r *SubAppRepository) TrackInstance(ctx context.Context, id string, deploymentID int64, component string, started time.Time) error {
	return r.db.WithContext(ctx).Exec(`INSERT INTO omw_sub_app_instance(container_id,deployment_id,component,started_at)
        VALUES(?,?,?,?) ON CONFLICT(container_id) DO NOTHING`, id, deploymentID, component, started).Error
}

// RetireInstance keeps the history after Docker confirms removal.
func (r *SubAppRepository) RetireInstance(ctx context.Context, id string) error {
	return r.db.WithContext(ctx).Table("omw_sub_app_instance").Where("container_id = ? AND removed_at IS NULL", id).Update("removed_at", time.Now()).Error
}

// SupersedeLive marks the app's live deployments other than keep as superseded.
func (r *SubAppRepository) SupersedeLive(ctx context.Context, appID, keep int64) error {
	return r.db.WithContext(ctx).Model(&SubAppDeployment{}).
		Where("app_id = ? AND status = ? AND id <> ?", appID, subapp_domain.DeploymentLive, keep).
		Update("status", subapp_domain.DeploymentSuperseded).Error
}

// Live reads the live release and config of every deployed app, or of one app when appID > 0.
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
		if err := db.Where("id = ?", *app.CurrentDeploymentID).Take(&item.Deployment).Error; err != nil {
			return nil, subAppError(err)
		}
		if err := db.Where("id = ?", item.Deployment.ReleaseID).Take(&item.Release).Error; err != nil {
			return nil, subAppError(err)
		}
		if err := db.Where("id = ?", item.Deployment.ConfigID).Take(&item.Config).Error; err != nil {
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
	err := json.Unmarshal(record.Manifest, &m)
	return m, err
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

// CheckDeploymentCaller requires a single consistent live pointer, credential generation and active instance.
func (r *SubAppRepository) CheckDeploymentCaller(ctx context.Context, appID, deploymentID, generation int64, containerID string) error {
	var allowed bool
	err := r.db.WithContext(ctx).Raw(`SELECT EXISTS (
 SELECT 1 FROM omw_sub_app a
 JOIN omw_sub_app_deployment d ON d.id=a.current_deployment_id AND d.app_id=a.id
 JOIN omw_sub_app_instance i ON i.deployment_id=d.id
 WHERE a.id=? AND NOT a.stopped AND d.id=? AND d.status=? AND d.credential_generation=?
 AND i.container_id=? AND i.removed_at IS NULL)`, appID, deploymentID, subapp_domain.DeploymentLive, generation, containerID).Scan(&allowed).Error
	if err != nil {
		return err
	}
	if !allowed {
		return subapp_domain.ErrDeploymentCredential
	}
	return nil
}
