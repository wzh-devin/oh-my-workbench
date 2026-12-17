package subapp

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	subapp_req "github.com/devin/oh-my-workbench/api/internal/domain/req/subapp"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/credentialkey"
)

// envItem is a stored variable; Value is empty for secrets, which live in the encrypted map.
type envItem struct {
	Key    string `json:"key"`
	Stage  string `json:"stage"`
	Secret bool   `json:"secret"`
	Value  string `json:"value,omitempty"`
}

// configDraft is a validated configuration before it is numbered and encrypted.
type configDraft struct {
	env       []envItem
	secrets   map[string]string
	egress    []string
	resources subapp_domain.Resources
	uses      []subapp_domain.UseGrant
	actions   []subapp_resp.ActionSettingResponse
}

// buildConfig validates a deploy request's configuration against the release manifest.
// Stage and secret flags of declared variables come from the manifest, never from the client.
func buildConfig(manifest subapp_domain.Manifest, input subapp_req.ConfigRequest, previous map[string]string) (configDraft, error) {
	static := manifest.Components.API == nil
	draft := configDraft{secrets: map[string]string{}}
	given := map[string]subapp_req.EnvValueRequest{}
	for _, item := range input.Env {
		if _, dup := given[item.Key]; dup {
			return draft, fmt.Errorf("%w：变量 %s 重复", subapp_domain.ErrInvalid, item.Key)
		}
		given[item.Key] = item
	}

	missing := make([]string, 0)
	for _, decl := range manifest.Env {
		item := given[decl.Key]
		value := item.Value
		delete(given, decl.Key)
		if strings.ContainsAny(value, "\x00\r\n") || item.Keep && (!decl.Secret || value != "" || previous[decl.Key] == "") {
			return draft, fmt.Errorf("%w：变量 %s 无效或无法复用", subapp_domain.ErrInvalid, decl.Key)
		}
		if item.Keep {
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
	for key := range given {
		return draft, fmt.Errorf("%w：变量 %s 未声明", subapp_domain.ErrInvalid, key)
	}
	if static && input.Resources != (subapp_req.ResourcesRequest{}) {
		return draft, subapp_domain.ErrInvalid
	}
	if err := manifest.ValidateEgress(draft.secrets[subapp_domain.DatabaseURL], input.Egress); err != nil {
		return draft, err
	}
	draft.egress = slices.Sorted(slices.Values(input.Egress))
	if !static {
		draft.resources = resourcesFor(manifest, input.Resources)
	}
	actions, err := actionSettings(manifest, input.Actions)
	if err != nil {
		return draft, err
	}
	draft.actions = actions
	return draft, nil
}

// addEnv separates secret bytes from displayable config metadata.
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
	idle := manifest.Resources.IdleMinutes
	if input.IdleMinutes != nil {
		idle = *input.IdleMinutes
	}
	return subapp_domain.Resources{
		MemoryMiB:   pick(input.MemoryMiB, manifest.Resources.MemoryMiB, subapp_domain.DefaultMemoryMiB),
		CPUMilli:    pick(input.CPUMilli, manifest.Resources.CPUMilli, subapp_domain.DefaultCPUMilli),
		IdleMinutes: idle,
	}
}

// actionSettings checks the switches for declared actions; effects may only get stricter.
func actionSettings(manifest subapp_domain.Manifest, input []subapp_req.ActionRequest) ([]subapp_resp.ActionSettingResponse, error) {
	given := map[string]subapp_req.ActionRequest{}
	for _, item := range input {
		if _, dup := given[item.Mode]; dup {
			return nil, fmt.Errorf("%w：操作重复", subapp_domain.ErrInvalid)
		}
		given[item.Mode] = item
	}
	settings := make([]subapp_resp.ActionSettingResponse, 0, len(manifest.Actions))
	for _, decl := range manifest.Actions {
		item, ok := given[decl.Mode]
		delete(given, decl.Mode)
		if !ok {
			settings = append(settings, subapp_resp.ActionSettingResponse{Mode: decl.Mode, Enabled: false, Effect: decl.Effect})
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

// configAAD binds a config's ciphertext to its app, release and number.
func configAAD(appID, releaseID int64, number int) []byte {
	return fmt.Appendf(nil, "omw-sub-app-config:%d:%d:%d", appID, releaseID, number)
}

// openSecrets decrypts a config's secret values.
func (s *Service) openSecrets(record repository.SubAppConfig) (map[string]string, error) {
	values := map[string]string{}
	if len(record.Secrets) == 0 {
		return values, nil
	}
	plain, err := credentialkey.Decrypt(s.cipher, record.Secrets, configAAD(record.AppID, record.ReleaseID, record.Number))
	if err != nil {
		return nil, err
	}
	return values, json.Unmarshal(plain, &values)
}

// sameConfig reports whether a draft equals a saved config, secrets included.
func (s *Service) sameConfig(draft configDraft, record repository.SubAppConfig) (bool, error) {
	var saved struct {
		env       []envItem
		egress    []string
		resources subapp_domain.Resources
		uses      []subapp_domain.UseGrant
		actions   []subapp_resp.ActionSettingResponse
	}
	for _, pair := range []struct {
		raw  json.RawMessage
		into any
	}{{record.Env, &saved.env}, {record.Egress, &saved.egress}, {record.Resources, &saved.resources}, {record.Uses, &saved.uses}, {record.Actions, &saved.actions}} {
		if err := json.Unmarshal(pair.raw, pair.into); err != nil {
			return false, err
		}
	}
	secrets, err := s.openSecrets(record)
	if err != nil {
		return false, err
	}
	same := slices.Equal(saved.env, draft.env) && slices.Equal(saved.egress, draft.egress) &&
		saved.resources == draft.resources && slices.Equal(saved.uses, draft.uses) && slices.Equal(saved.actions, draft.actions) && maps.Equal(secrets, draft.secrets)
	return same, nil
}

// sealConfig turns a draft into a numbered record with encrypted secrets.
func (s *Service) sealConfig(draft configDraft, id, appID, releaseID int64, number int, userID int64) (repository.SubAppConfig, error) {
	record := repository.SubAppConfig{ID: id, AppID: appID, ReleaseID: releaseID, Number: number, CreatedBy: userID, CreatedAt: time.Now()}
	if draft.env == nil {
		draft.env = []envItem{}
	}
	var err error
	for _, pair := range []struct {
		value any
		into  *json.RawMessage
	}{{draft.env, &record.Env}, {draft.egress, &record.Egress}, {draft.resources, &record.Resources}, {draft.uses, &record.Uses}, {draft.actions, &record.Actions}} {
		if *pair.into, err = json.Marshal(pair.value); err != nil {
			return record, err
		}
	}
	if len(draft.secrets) > 0 {
		plain, err := json.Marshal(draft.secrets)
		if err != nil {
			return record, err
		}
		if record.Secrets, err = credentialkey.Encrypt(s.cipher, plain, configAAD(appID, releaseID, number)); err != nil {
			return record, err
		}
	}
	return record, nil
}

// configView shows a saved config without secret values.
func configView(record repository.SubAppConfig, liveID int64) (subapp_resp.ConfigResponse, error) {
	view := subapp_resp.ConfigResponse{ID: record.ID, ReleaseID: record.ReleaseID, Number: record.Number, Live: record.ID == liveID, CreatedAt: record.CreatedAt}
	var env []envItem
	for _, pair := range []struct {
		raw  json.RawMessage
		into any
	}{{record.Env, &env}, {record.Egress, &view.Egress}, {record.Resources, &view.Resources}, {record.Uses, &view.Uses}, {record.Actions, &view.Actions}} {
		if err := json.Unmarshal(pair.raw, pair.into); err != nil {
			return view, err
		}
	}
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
