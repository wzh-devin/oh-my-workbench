package subapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/joho/godotenv"

	subapp_req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/credentialkey"
)

// databaseURLSecret is where the storage address is kept among a config's encrypted values.
const databaseURLSecret = "DATABASE_URL"

// envItem is a stored variable; Value is empty for secrets, which live in the encrypted map.
type envItem struct {
	Key    string `json:"key"`
	Stage  string `json:"stage"`
	Secret bool   `json:"secret"`
	Value  string `json:"value,omitempty"`
}

// storageItem is the stored storage choice; the address itself is a secret.
type storageItem struct {
	Kind         string `json:"kind"`
	DatabaseHost string `json:"databaseHost,omitempty"`
}

// configDraft is a validated configuration before it is numbered and encrypted.
type configDraft struct {
	env       []envItem
	secrets   map[string]string
	storage   storageItem
	egress    []string
	resources subapp_domain.Resources
	actions   []subapp_resp.ActionSettingResponse
}

// ParseEnv splits .env text into pairs in file order; nothing is stored.
func (s *Service) ParseEnv(input subapp_req.ParseEnvRequest) ([]subapp_resp.EnvPairResponse, error) {
	values, err := godotenv.Unmarshal(input.Text)
	if err != nil {
		return nil, fmt.Errorf("%w：无法解析 .env 内容", subapp_domain.ErrInvalid)
	}
	pairs := make([]subapp_resp.EnvPairResponse, 0, len(values))
	seen := map[string]bool{}
	// godotenv returns a map; keep the order keys appear in the text.
	for _, line := range strings.Split(input.Text, "\n") {
		key, _, ok := strings.Cut(strings.TrimPrefix(strings.TrimSpace(line), "export "), "=")
		key = strings.TrimSpace(key)
		if value, found := values[key]; ok && found && !seen[key] {
			seen[key] = true
			pairs = append(pairs, subapp_resp.EnvPairResponse{Key: key, Value: value})
		}
	}
	return pairs, nil
}

// TestDatabase opens a connection to a Postgres address and reads its version.
func (s *Service) TestDatabase(ctx context.Context, appID int64, input subapp_req.TestDatabaseRequest) (subapp_resp.DatabaseTestResponse, error) {
	address := input.URL
	if input.KeepCurrent {
		latest, err := s.repo.SubApp.LatestConfig(ctx, appID)
		if err != nil {
			return subapp_resp.DatabaseTestResponse{}, err
		}
		secrets, err := s.openSecrets(latest)
		if err != nil {
			return subapp_resp.DatabaseTestResponse{}, err
		}
		address = secrets[databaseURLSecret]
	} else if _, err := s.repo.SubApp.App(ctx, appID); err != nil {
		return subapp_resp.DatabaseTestResponse{}, err
	}
	if _, err := databaseHost(address); err != nil {
		return subapp_resp.DatabaseTestResponse{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	started := time.Now()
	conn, err := pgx.Connect(ctx, address)
	if err != nil {
		return subapp_resp.DatabaseTestResponse{}, fmt.Errorf("%w：%s", subapp_domain.ErrDatabaseConnect, connectReason(err))
	}
	defer conn.Close(context.Background())
	var version string
	if err := conn.QueryRow(ctx, "SHOW server_version").Scan(&version); err != nil {
		return subapp_resp.DatabaseTestResponse{}, fmt.Errorf("%w：%s", subapp_domain.ErrDatabaseConnect, connectReason(err))
	}
	return subapp_resp.DatabaseTestResponse{ServerVersion: version, LatencyMs: time.Since(started).Milliseconds()}, nil
}

// connectReason keeps the driver's reason without echoing the address, which may hold a password.
// pgx joins one error per attempt (each host, TLS then plain); the first attempt says enough.
func connectReason(err error) string {
	var connectErr *pgconn.ConnectError
	if errors.As(err, &connectErr) {
		cause := connectErr.Unwrap()
		if joined, ok := cause.(interface{ Unwrap() []error }); ok && len(joined.Unwrap()) > 0 {
			cause = joined.Unwrap()[0]
		}
		return cause.Error()
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "连接超时"
	}
	return err.Error()
}

// databaseHost validates a Postgres URL and returns host:port for display.
func databaseHost(address string) (string, error) {
	parsed, err := url.Parse(strings.TrimSpace(address))
	if err != nil || (parsed.Scheme != "postgres" && parsed.Scheme != "postgresql") || parsed.Hostname() == "" {
		return "", subapp_domain.ErrDatabaseURL
	}
	port := parsed.Port()
	if port == "" {
		port = "5432"
	}
	return parsed.Hostname() + ":" + port, nil
}

// buildConfig validates a deploy request's configuration against the release manifest.
// Stage and secret flags of declared variables come from the manifest, never from the client.
func buildConfig(manifest subapp_domain.Manifest, input subapp_req.ConfigRequest, previous map[string]string) (configDraft, error) {
	static := manifest.Runtime == subapp_domain.RuntimeStatic
	draft := configDraft{secrets: map[string]string{}}
	given := map[string]subapp_req.EnvValueRequest{}
	for _, item := range input.Env {
		if _, dup := given[item.Key]; dup {
			return draft, fmt.Errorf("%w：变量 %s 重复", subapp_domain.ErrInvalid, item.Key)
		}
		given[item.Key] = item
	}
	declared := map[string]bool{}
	missing := make([]string, 0)
	for _, decl := range manifest.Env {
		declared[decl.Key] = true
		item := given[decl.Key]
		value := item.Value
		if decl.Secret && item.Keep {
			value = previous[decl.Key]
		}
		if value == "" {
			if decl.Required {
				missing = append(missing, decl.Key)
			}
			continue
		}
		draft.addEnv(decl.Key, decl.Stage, decl.Secret, value)
	}
	if len(missing) > 0 {
		return draft, fmt.Errorf("%w：缺少必填变量 %s", subapp_domain.ErrConfigIncomplete, strings.Join(missing, "、"))
	}
	for _, item := range input.Env {
		if declared[item.Key] {
			continue
		}
		// Variables the manifest does not declare can only reach a server process, never a static page.
		if static || item.Stage != subapp_domain.StageRuntime || !subapp_domain.ValidEnvKey(item.Key) {
			return draft, fmt.Errorf("%w：变量 %s 未在 manifest 中声明", subapp_domain.ErrInvalid, item.Key)
		}
		value := item.Value
		if item.Secret && item.Keep {
			value = previous[item.Key]
		}
		if value != "" {
			draft.addEnv(item.Key, item.Stage, item.Secret, value)
		}
	}
	if static {
		draft.storage = storageItem{Kind: subapp_domain.StorageNone}
		draft.egress = []string{}
		draft.actions = []subapp_resp.ActionSettingResponse{}
		return draft, nil
	}
	draft.storage = storageItem{Kind: input.Storage.Kind}
	if input.Storage.Kind == subapp_domain.StoragePostgres {
		address := input.Storage.DatabaseURL
		if input.Storage.KeepDatabaseURL {
			address = previous[databaseURLSecret]
		}
		host, err := databaseHost(address)
		if err != nil {
			return draft, err
		}
		draft.storage.DatabaseHost = host
		draft.secrets[databaseURLSecret] = strings.TrimSpace(address)
	}
	egress := map[string]bool{}
	for _, host := range input.Egress {
		host = strings.ToLower(strings.TrimSpace(host))
		if !subapp_domain.ValidEgressHost(host) {
			return draft, fmt.Errorf("%w：出口 %q 需要写成 主机:端口", subapp_domain.ErrInvalid, host)
		}
		egress[host] = true
	}
	if draft.storage.DatabaseHost != "" {
		egress[draft.storage.DatabaseHost] = true
	}
	draft.egress = slices.Sorted(maps.Keys(egress))
	draft.resources = resourcesFor(manifest, input.Resources)
	actions, err := actionSettings(manifest, input.Actions)
	if err != nil {
		return draft, err
	}
	draft.actions = actions
	return draft, nil
}

func (d *configDraft) addEnv(key, stage string, secret bool, value string) {
	if secret {
		d.secrets[key] = value
		d.env = append(d.env, envItem{Key: key, Stage: stage, Secret: true})
		return
	}
	d.env = append(d.env, envItem{Key: key, Stage: stage, Value: value})
}

// resourcesFor fills unset limits from the manifest, then from the defaults.
func resourcesFor(manifest subapp_domain.Manifest, input subapp_req.ResourcesRequest) subapp_domain.Resources {
	pick := func(values ...int) int {
		for _, v := range values {
			if v > 0 {
				return v
			}
		}
		return 0
	}
	return subapp_domain.Resources{
		MemoryMiB:   pick(input.MemoryMiB, manifest.Resources.MemoryMiB, subapp_domain.DefaultMemoryMiB),
		CPUMilli:    pick(input.CPUMilli, manifest.Resources.CPUMilli, subapp_domain.DefaultCPUMilli),
		IdleMinutes: input.IdleMinutes,
	}
}

// actionSettings checks the switches for declared actions; effects may only get stricter.
func actionSettings(manifest subapp_domain.Manifest, input []subapp_req.ActionRequest) ([]subapp_resp.ActionSettingResponse, error) {
	given := map[string]subapp_req.ActionRequest{}
	for _, item := range input {
		given[item.Mode] = item
	}
	settings := make([]subapp_resp.ActionSettingResponse, 0, len(manifest.Actions))
	for _, decl := range manifest.Actions {
		item, ok := given[decl.Mode]
		delete(given, decl.Mode)
		if !ok {
			settings = append(settings, subapp_resp.ActionSettingResponse{Mode: decl.Mode, Enabled: true, Effect: decl.Effect})
			continue
		}
		if !subapp_domain.AtLeastAsStrict(decl.Effect, item.Effect) {
			return nil, fmt.Errorf("%w：action %s 的级别只能调严", subapp_domain.ErrInvalid, decl.Mode)
		}
		settings = append(settings, subapp_resp.ActionSettingResponse{Mode: decl.Mode, Enabled: item.Enabled, Effect: item.Effect})
	}
	for mode := range given {
		return nil, fmt.Errorf("%w：action %s 未在 manifest 中声明", subapp_domain.ErrInvalid, mode)
	}
	return settings, nil
}

// configAAD binds a config's ciphertext to its app and number.
func configAAD(appID int64, number int) []byte {
	return fmt.Appendf(nil, "omw-sub-app-config:%d:%d", appID, number)
}

// openSecrets decrypts a config's secret values.
func (s *Service) openSecrets(record repository.SubAppConfig) (map[string]string, error) {
	values := map[string]string{}
	if len(record.Secrets) == 0 {
		return values, nil
	}
	plain, err := credentialkey.Decrypt(s.cipher, record.Secrets, configAAD(record.AppID, record.Number))
	if err != nil {
		return nil, err
	}
	return values, json.Unmarshal(plain, &values)
}

// sameConfig reports whether a draft equals a saved config, secrets included.
func (s *Service) sameConfig(draft configDraft, record repository.SubAppConfig) (bool, error) {
	var saved struct {
		env       []envItem
		storage   storageItem
		egress    []string
		resources subapp_domain.Resources
		actions   []subapp_resp.ActionSettingResponse
	}
	for _, pair := range []struct {
		raw  json.RawMessage
		into any
	}{{record.Env, &saved.env}, {record.Storage, &saved.storage}, {record.Egress, &saved.egress}, {record.Resources, &saved.resources}, {record.Actions, &saved.actions}} {
		if err := json.Unmarshal(pair.raw, pair.into); err != nil {
			return false, err
		}
	}
	secrets, err := s.openSecrets(record)
	if err != nil {
		return false, err
	}
	same := slices.Equal(saved.env, draft.env) && saved.storage == draft.storage && slices.Equal(saved.egress, draft.egress) &&
		saved.resources == draft.resources && slices.Equal(saved.actions, draft.actions) && maps.Equal(secrets, draft.secrets)
	return same, nil
}

// sealConfig turns a draft into a numbered record with encrypted secrets.
func (s *Service) sealConfig(draft configDraft, id, appID int64, number int, userID int64) (repository.SubAppConfig, error) {
	record := repository.SubAppConfig{ID: id, AppID: appID, Number: number, CreatedBy: userID, CreatedAt: time.Now()}
	if draft.env == nil {
		draft.env = []envItem{}
	}
	var err error
	for _, pair := range []struct {
		value any
		into  *json.RawMessage
	}{{draft.env, &record.Env}, {draft.storage, &record.Storage}, {draft.egress, &record.Egress}, {draft.resources, &record.Resources}, {draft.actions, &record.Actions}} {
		if *pair.into, err = json.Marshal(pair.value); err != nil {
			return record, err
		}
	}
	if len(draft.secrets) > 0 {
		plain, err := json.Marshal(draft.secrets)
		if err != nil {
			return record, err
		}
		if record.Secrets, err = credentialkey.Encrypt(s.cipher, plain, configAAD(appID, number)); err != nil {
			return record, err
		}
	}
	return record, nil
}

// configView shows a saved config without secret values.
func configView(record repository.SubAppConfig, liveID int64) (subapp_resp.ConfigResponse, error) {
	view := subapp_resp.ConfigResponse{ID: record.ID, Number: record.Number, Live: record.ID == liveID, CreatedAt: record.CreatedAt}
	var env []envItem
	var storage storageItem
	for _, pair := range []struct {
		raw  json.RawMessage
		into any
	}{{record.Env, &env}, {record.Storage, &storage}, {record.Egress, &view.Egress}, {record.Resources, &view.Resources}, {record.Actions, &view.Actions}} {
		if err := json.Unmarshal(pair.raw, pair.into); err != nil {
			return view, err
		}
	}
	view.Storage = subapp_resp.StorageResponse{Kind: storage.Kind, DatabaseHost: storage.DatabaseHost}
	view.Env = make([]subapp_resp.EnvValueResponse, 0, len(env))
	for _, item := range env {
		view.Env = append(view.Env, subapp_resp.EnvValueResponse{Key: item.Key, Stage: item.Stage, Secret: item.Secret, Value: item.Value, HasValue: true})
	}
	return view, nil
}

// Configs lists an app's configuration versions.
func (s *Service) Configs(ctx context.Context, appID int64) ([]subapp_resp.ConfigResponse, error) {
	app, err := s.repo.SubApp.App(ctx, appID)
	if err != nil {
		return nil, err
	}
	liveConfig := int64(0)
	if app.CurrentDeploymentID != nil {
		live, err := s.repo.SubApp.Deployment(ctx, appID, *app.CurrentDeploymentID)
		if err != nil {
			return nil, err
		}
		liveConfig = live.ConfigID
	}
	records, err := s.repo.SubApp.Configs(ctx, appID)
	if err != nil {
		return nil, err
	}
	items := make([]subapp_resp.ConfigResponse, 0, len(records))
	for _, record := range records {
		view, err := configView(record, liveConfig)
		if err != nil {
			return nil, err
		}
		items = append(items, view)
	}
	return items, nil
}
