package chat

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	workbench_domain "github.com/devin/oh-my-workbench/api/internal/domain/workbench"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	action_service "github.com/devin/oh-my-workbench/api/internal/service/action"
	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
)

// RegisterApps 在启动时验证目录，避免工具同名或缺失权限配置。
func (s *Service) RegisterApps(apps ...appaction.App) error {
	valid := regexp.MustCompile("^[a-z][a-z0-9_]*$")
	validHref := regexp.MustCompile(`^/[a-z][a-z0-9_/-]*$`)
	validMode := regexp.MustCompile(`^[a-z][a-z0-9]*\.[a-z][a-z0-9_]*$`)
	seen := map[string]bool{appaction.LoadMode: true, appaction.SandboxInventoryMode: true, appaction.AppInspectionMode: true, appaction.AppManagementMode: true, appaction.AppCreationMode: true, appaction.AppPublicationMode: true}
	for _, app := range apps {
		if app.Lifetime == nil || plugin_domain.IsExtensionID(app.ID) || app.InstallationID != 0 || !valid.MatchString(app.ID) || app.Name == "" || app.Summary == "" || app.Instructions == "" || !validHref.MatchString(app.Href) || len(app.Actions) == 0 || seen[app.ID] || seen[app.Href] {
			return fmt.Errorf("invalid workbench app %q", app.ID)
		}
		seen[app.ID], seen[app.Href] = true, true
		for _, action := range app.Actions {
			name := action.ToolName
			if name == "" || len(name) > 64 || seen[action.AppMode] || !validMode.MatchString(action.AppMode) || seen[name] || action.Bind == nil || action.Description == "" || action.Title == "" {
				return fmt.Errorf("invalid workbench tool %q", name)
			}
			switch action.Effect {
			case appaction.Read, appaction.Sensitive, appaction.Write, appaction.Upload, appaction.Destructive:
			default:
				return fmt.Errorf("missing workbench policy %q", name)
			}
			seen[name], seen[action.AppMode] = true, true
		}
		// Preloaded schemas are disclosed without a request, so only read modes of this app qualify.
		for _, mode := range app.Preload {
			if !slices.ContainsFunc(app.Actions, func(action appaction.Action) bool { return action.AppMode == mode && action.Effect == appaction.Read }) {
				return fmt.Errorf("invalid workbench preload %q", mode)
			}
		}
	}
	s.apps = apps
	return nil
}

// Apps 提供应用目录，动作只向 Web 公开标识与显示名。
func (s *Service) Apps() []appaction.App {
	visible := make([]appaction.App, 0, len(s.apps))
	for _, app := range s.apps {
		if app.Lifetime() != nil {
			visible = append(visible, app)
		}
	}
	if s.PublishedApps != nil {
		visible = append(visible, s.PublishedApps()...)
	}
	return visible
}

// managementError keeps builder and database errors out of model input and prevents blind retries.
func managementError(err error) error {
	switch {
	case errors.Is(err, subapp_domain.ErrWorkspaceDraft):
		return errors.New("A project with this slug already exists in this workspace. Find its omw.json under apps/ and continue there. Do not create another starter.")
	case errors.Is(err, subapp_domain.ErrWorkspaceBuilder):
		return errors.New("Enable the workspace builder socket and approve omw.local/workspace/apps on the API, builder and deployer. No release was built.")
	case errors.Is(err, subapp_domain.ErrWorkspaceSource):
		return errors.New("Check omw.json, public/index.html and public/app.js. Fullstack projects also require server/api.mjs and the Dockerfile.")
	case errors.Is(err, subapp_domain.ErrWorkspaceBuild):
		return errors.New("Container build failed. Check builder availability and repository approval, omw.json, Dockerfile and dependencies.")
	case errors.Is(err, subapp_domain.ErrSlugTaken), errors.Is(err, subapp_domain.ErrSlugReserved):
		return errors.New("App slug unavailable. For updates use inspect_app overview with the referenced appId and edit projectRoot in place. If missing, request an @ reference or check the workspace binding. For a new project choose another slug.")
	case errors.Is(err, appaction.ErrArguments), errors.Is(err, subapp_domain.ErrInvalid):
		return appaction.ErrArguments
	case errors.Is(err, subapp_domain.ErrConflict), errors.Is(err, subapp_domain.ErrVersionTaken):
		return errors.New("App state or version conflict. Inspect the current overview and configuration before a new review.")
	case errors.Is(err, subapp_domain.ErrNotFound), errors.Is(err, subapp_domain.ErrNotDeployed):
		return errors.New("App or requested deployment artifact unavailable. Check the referenced app and its IDs.")
	case errors.Is(err, subapp_domain.ErrDraining):
		return errors.New("An app operation is in progress. Inspect its status before proceeding.")
	case errors.Is(err, subapp_domain.ErrConfigIncomplete):
		return errors.New("Configuration incomplete. Check required variables and configure secrets in App Center.")
	default:
		return errors.New("App management could not be confirmed. Check deployment, build and health records before any retry.")
	}
}

// MentionApps includes installed apps even when stopped or without business actions. It grants no execution rights.
func (s *Service) MentionApps(ctx context.Context) ([]appaction.App, error) {
	apps := s.Apps()
	if s.ManageApps == nil {
		return apps, nil
	}
	// A monitoring outage must not prevent references or recovery operations.
	list, err := s.repository.SubApp.Apps(ctx)
	if err != nil {
		return nil, err
	}
	seen := make(map[string]bool, len(apps))
	for _, app := range apps {
		seen[app.ID] = true
	}
	for _, item := range list {
		key := strconv.FormatInt(item.ID, 10)
		id := appaction.InstalledPrefix + item.Slug
		if !seen[id] {
			mention := appaction.App{ID: id, InstallationID: item.ID, Name: item.Name, Keywords: item.Slug, Summary: item.Summary, Href: "/apps/" + key, Actions: []appaction.Action{}}
			if item.CatalogReleaseID != nil {
				mention.CatalogKey = item.Slug
			}
			apps = append(apps, mention)
		}
	}
	return apps, nil
}

// resolveApps resolves structured references against the current catalog and pins the server-side installation ID.
func (s *Service) resolveApps(ctx context.Context, attachments []agent_req.MessageAttachmentRequest, installations map[string]int64) error {
	var mentions []appaction.App
	for idx := range attachments {
		ref := &attachments[idx]
		if ref.Kind != agent_domain.AttachmentKindApp && ref.Kind != agent_domain.AttachmentKindPage {
			continue
		}
		if ref.Kind == agent_domain.AttachmentKindApp && plugin_domain.IsExtensionID(ref.AppID) {
			if s.extensions == nil {
				return agent_domain.ErrSessionInvalid
			}
			name, err := s.extensions.ExtensionName(ctx, ref.AppID)
			if errors.Is(err, plugin_domain.ErrNotFound) {
				return agent_domain.ErrSessionInvalid
			}
			if err != nil {
				return err
			}
			ref.Name, ref.Href = name, "/agent/settings/plugins?ext="+ref.AppID
			continue
		}
		if mentions == nil {
			var err error
			mentions, err = s.MentionApps(ctx)
			if err != nil {
				return err
			}
		}
		found := false
		for _, app := range mentions {
			if (ref.Kind == agent_domain.AttachmentKindApp && ref.AppID == app.ID) || (ref.Kind == agent_domain.AttachmentKindPage && ref.Href == app.Href) {
				ref.AppID, ref.Name, ref.Href = app.ID, app.Name, app.Href
				if app.InstallationID != 0 {
					installations[app.ID] = app.InstallationID
				}
				found = true
				break
			}
		}
		if ref.Kind == agent_domain.AttachmentKindApp && !found {
			return agent_domain.ErrSessionInvalid
		}
	}
	return nil
}

// rememberApps merges trusted installation bindings from this turn with the saved session references.
func rememberApps(session *repository.AgentSession, messages []agent_dto.ContextMessage, installations map[string]int64) (map[string]bool, error) {
	config, err := jsonconfig.Parse(session.Config)
	if err != nil {
		return nil, err
	}
	const appIDsKey, bindingsKey = "appIds", "appInstallations"
	var pinned map[string]int64
	if raw, exists := config[bindingsKey]; exists {
		if err := json.Unmarshal(raw, &pinned); err != nil {
			return nil, err
		}
	}
	// A slug can be reused after uninstall. Only a fresh reference or publication may replace its binding.
	for key, id := range pinned {
		if _, exists := installations[key]; !exists {
			installations[key] = id
		}
	}
	ids := []string{}
	if raw, exists := config[appIDsKey]; exists {
		if err := json.Unmarshal(raw, &ids); err != nil {
			return nil, err
		}
		// Once backfilled, only the new message can add an app. History trimming never removes one.
		if len(messages) > 0 {
			messages = messages[len(messages)-1:]
		}
	}
	selected := make(map[string]bool, len(ids))
	for _, id := range ids {
		selected[id] = true
	}
	previous := len(ids)
	for key := range installations {
		selected[key] = true
	}
	for _, message := range messages {
		if message.Role != agent_domain.MessageRoleUser {
			continue
		}
		for _, part := range message.Parts {
			if part.AppID != "" && !selected[part.AppID] && !strings.HasPrefix(part.AppID, appaction.InstalledPrefix) {
				selected[part.AppID] = true
				ids = append(ids, part.AppID)
			}
		}
	}
	if len(ids) > previous || !maps.Equal(pinned, installations) {
		config[bindingsKey], err = json.Marshal(installations)
		if err != nil {
			return nil, err
		}
		config[appIDsKey], err = json.Marshal(ids)
		if err != nil {
			return nil, err
		}
		session.Config, err = jsonconfig.Marshal(config)
	}
	return selected, err
}

// appStatusSnapshot projects the app center's observations only for installations the user referenced.
func (s *Service) appStatusSnapshot(ctx context.Context, installations map[string]int64) (string, error) {
	list, err := s.AppSummaries(ctx)
	if err != nil {
		return "", err
	}
	// A failed update can coexist with a healthy live release. Keep both states and preserve missing samples as null.
	type observation struct {
		Name            string                                 `json:"name"`
		Status          string                                 `json:"status"`
		Detail          string                                 `json:"detail,omitempty"`
		LiveVersion     string                                 `json:"liveVersion,omitempty"`
		PendingVersion  string                                 `json:"pendingVersion,omitempty"`
		BuildPhase      string                                 `json:"buildPhase,omitempty"`
		LastDeployment  *subapp_resp.DeploymentSummaryResponse `json:"lastDeployment"`
		LastCheckedAt   *time.Time                             `json:"lastCheckedAt"`
		Availability24h *float64                               `json:"availability24h"`
		Requests24h     int64                                  `json:"requests24h"`
	}
	apps := make(map[string]observation)
	for _, item := range list.Items {
		id := appaction.InstalledPrefix + item.Slug
		if installations[id] == item.ID {
			apps[id] = observation{
				Name: item.Name, Status: item.Status, Detail: item.StatusDetail,
				LiveVersion: item.LiveVersion, PendingVersion: item.PendingVersion, BuildPhase: item.ActiveBuildPhase,
				LastDeployment: item.LastDeployment, LastCheckedAt: item.LastCheckedAt,
				Availability24h: item.Availability, Requests24h: item.Requests24h,
			}
		}
	}
	data, err := json.Marshal(map[string]any{"observedAt": time.Now().UTC(), "apps": apps})
	return string(data), err
}

// pendingFiles finds the most recent user file batch. An accepted transfer closes the pending selection.
func pendingFiles(messages []agent_dto.ContextMessage, uploads map[string]bool) (string, []*agent_dto.ContextFile) {
	for i := len(messages) - 1; i >= 0; i-- {
		msg := messages[i]
		var files []*agent_dto.ContextFile
		for _, part := range msg.Parts {
			if msg.Role == agent_domain.MessageRoleUser && part.File != nil {
				files = append(files, part.File)
			}
			if msg.Role == agent_domain.MessageRoleAssistant && uploads[part.ToolName] && !part.IsError {
				// A store choice or a request for a file number is still waiting for a follow-up.
				var receipt struct {
					ID       string `json:"id"`
					UploadID string `json:"uploadId"`
				}
				if json.Unmarshal([]byte(part.Output), &receipt) == nil && (receipt.ID != "" || receipt.UploadID != "") {
					return "", nil
				}
			}
		}
		if len(files) > 0 {
			return msg.ID, files
		}
	}
	return "", nil
}

// bindAppTools lists granted operations and binds referenced apps, workspace inventory, skills and MCP tools.
func (s *Service) bindAppTools(run *agent_dto.RunInput, input agent_req.SendMessageRequest, skills []appaction.Skill, servers []appaction.MCPServer, selected map[string]bool, installations map[string]int64, chat *repository.AgentSession) {
	// 模型的能力声明独立于实测记录，实际应用权限仍按本次会话授权计算。
	enabled := slices.Contains(run.Model.Checks, agent_domain.ModelCheckTools)
	if run.Model.ToolCalling != nil {
		enabled = *run.Model.ToolCalling
	}
	if !enabled {
		return
	}
	actions := map[string]appaction.Action{}
	if !run.PlanMode && run.Workspace != nil {
		if s.CreateApp != nil {
			creation := s.CreateApp(run.Workspace.RootKey)
			run.AppCreation = &creation
			actions[creation.AppMode] = creation
		}
		if s.PublishApp != nil {
			sessionID, workspaceID := chat.ID, *chat.WorkspaceID
			publication := s.PublishApp(run.Workspace.RootKey, installations, func(ctx context.Context, tx *repository.Store, key string, id int64) error {
				// Join the release transaction so an unsuccessful publication cannot grant access.
				session, err := tx.AgentSession.Lock(ctx, sessionID)
				if err != nil {
					return err
				}
				if session.WorkspaceID == nil || *session.WorkspaceID != workspaceID {
					return subapp_domain.ErrConflict
				}
				if _, err = rememberApps(&session, nil, map[string]int64{key: id}); err != nil {
					return err
				}
				return tx.AgentSession.SaveConfig(ctx, sessionID, session.Config)
			})
			run.AppPublication = &publication
			run.AwaitAppPublication = len(installations) == 0
			actions[publication.AppMode] = publication
		}
	}
	if (len(installations) > 0 || run.AppPublication != nil) && s.InspectApps != nil {
		var workspaceID string
		if run.Workspace != nil {
			workspaceID = run.Workspace.WorkspaceID
		}
		inspection := s.InspectApps(installations, workspaceID)
		run.AppInspection = &inspection
		actions[inspection.AppMode] = inspection
	}
	if !run.PlanMode && (len(installations) > 0 || run.AppPublication != nil) && s.ManageApps != nil {
		management := s.ManageApps(installations)
		run.AppManagement = &management
		actions[management.AppMode] = management
	}
	if run.Workspace != nil && run.Workspace.Inventory != nil {
		inventory := run.Workspace.Inventory
		actions[inventory.AppMode] = *inventory
	}
	uploads := map[string]bool{}
	for _, skill := range skills {
		actions[skill.Read.AppMode] = skill.Read
		run.Skills = append(run.Skills, agent_dto.SkillManifest{
			ID: skill.ID, Name: skill.Name, Description: skill.Description, Source: skill.Source, Version: skill.Version,
			Digest: skill.Digest, Dir: skill.Dir, Instructions: skill.Instructions, Files: skill.Files,
			ReadMode: skill.Read.AppMode, Referenced: selected[skill.ID],
		})
	}
	for _, server := range servers {
		manifest := agent_dto.MCPServerManifest{ID: server.ID, Name: server.Name, Host: server.Host, Source: server.Source}
		for _, action := range server.Tools {
			if run.PlanMode && action.Effect != appaction.Read {
				continue
			}
			actions[action.AppMode] = action
			manifest.Tools = append(manifest.Tools, agent_dto.MCPTool{
				Name: strings.TrimPrefix(action.AppMode, server.ID+"."), AppMode: action.AppMode, Description: action.Description,
				ParametersJSON: action.Schema, ReadOnly: action.Effect == appaction.Read,
			})
		}
		if len(manifest.Tools) > 0 {
			run.MCPServers = append(run.MCPServers, manifest)
		}
	}
	activations := map[string]*workbench_domain.Activation{}
	owners := map[string]string{}
	for _, app := range s.Apps() {
		lifetime := app.Lifetime()
		if lifetime == nil {
			continue
		}
		entry := agent_dto.AppDirectoryEntry{AppID: app.ID, Name: app.Name}
		manifest := agent_dto.AppManifest{AppID: app.ID, Instructions: app.Instructions}
		for _, action := range app.Actions {
			if run.PlanMode && action.Effect != appaction.Read {
				continue
			}
			entry.Operations = append(entry.Operations, action.AppMode)
			// Discovery must never grant a schema, attachment access or a dispatch target.
			if !selected[app.ID] || installations[app.ID] != app.InstallationID {
				continue
			}
			actions[action.AppMode] = action
			activations[action.AppMode] = lifetime
			owners[action.AppMode] = app.ID
			if action.Effect == appaction.Upload && action.Binding.InstallationID == 0 {
				uploads[action.ToolName] = true
			}
			manifest.Tools = append(manifest.Tools, agent_dto.AppTool{
				Name: action.ToolName, AppMode: action.AppMode, Description: action.Description, ParametersJSON: action.Schema,
				Preload: slices.Contains(app.Preload, action.AppMode), ReadOnly: action.Effect == appaction.Read,
			})
		}
		if len(entry.Operations) > 0 {
			run.AppDirectory = append(run.AppDirectory, entry)
		}
		if len(manifest.Tools) > 0 {
			run.Apps = append(run.Apps, manifest)
		}
	}
	if len(actions) == 0 {
		return
	}
	source, refs := pendingFiles(run.Context, uploads)
	var files []appaction.Attachment
	var names []string
	for _, ref := range refs {
		names = append(names, ref.Name)
		files = append(files, appaction.Attachment{
			Name: ref.Name, Key: fmt.Sprintf("attachment-%s-%d", source, len(files)+1),
			// Verify the same workspace file at execution time, including after an approval wait.
			Read: func(ctx context.Context) ([]byte, string, error) {
				if ref.Path == "" && ref.Content != "" {
					return []byte(ref.Content), ref.MediaType, nil
				}
				if run.Workspace == nil || s.workspaceRuntime.Storage == nil || path.Dir(ref.Path) != "uploads" || path.Clean(ref.Path) != ref.Path || strings.Contains(ref.Path, "\\") {
					return nil, "", appaction.ErrAttachment
				}
				data, mime, err := s.workspaceRuntime.Storage.ReadFileBytes(ctx, run.Workspace.RootKey, ref.Path)
				if err != nil || int64(len(data)) != ref.Size {
					return nil, "", appaction.ErrAttachment
				}
				digest := sha256.Sum256(data)
				if ref.SHA256 != "" && ref.SHA256 != hex.EncodeToString(digest[:]) {
					return nil, "", appaction.ErrAttachment
				}
				return data, mime, nil
			},
		})
	}
	if len(files) > 0 {
		for _, app := range run.Apps {
			for i, tool := range app.Tools {
				if uploads[tool.Name] {
					app.Tools[i].OnLoad = true
				}
			}
		}
	}
	selections := map[string]appaction.Selection{}
	used := map[string]bool{}
	// gRPC 按序处理控制帧，按调用标识去重，拒绝在同一 Run 重放。
	run.InvokeApp = func(ctx context.Context, callID, appMode, raw string) (string, string, error) {
		action, ok := actions[appMode]
		lifetime := activations[appMode]
		if !ok || used[callID] {
			return "", "", errors.New("Operation not available or call already handled.")
		}
		used[callID] = true
		// Capture the generation at binding and cancel any outstanding approval on disable.
		if lifetime != nil {
			callCtx, release := lifetime.Begin(ctx)
			if release == nil {
				return "", "", errors.New("Application disabled.")
			}
			defer release()
			ctx = callCtx
		}
		var call appaction.Call
		var err error
		if action.Prepare != nil {
			call, err = action.Prepare(ctx, raw)
			if err != nil {
				return "", "", managementError(err)
			}
		} else {
			call, err = action.Bind(raw)
			if err != nil {
				return "", "", err
			}
		}
		// Only a pending upload may reuse files selected in an earlier turn.
		availableFiles := files
		if source != run.UserMessageID && action.Effect != appaction.Upload {
			availableFiles = nil
		}
		// Only bundled handlers can consume a file picker. External uploads always require write policy.
		if action.Effect == appaction.Upload && action.Binding.InstallationID != 0 {
			action.Effect = appaction.Write
		} else if action.Effect == appaction.Upload && len(names) > 0 {
			action.Effect = appaction.Write
			call.Preview["attachments"] = names
		}
		if key, ok := call.Preview["selectionId"].(string); ok {
			selection, exists := selections[key]
			if !exists {
				return "", "", appaction.ErrArguments
			}
			delete(call.Preview, "selectionId")
			call.Preview["selectedItems"] = selection.Names
		}
		if input.ApprovalMode != agent_domain.ApprovalFull && (action.Effect == appaction.Sensitive || action.Effect == appaction.Destructive || action.Effect == appaction.Write && input.ApprovalMode != agent_domain.ApprovalAuto) {
			waiting, cancel := context.WithTimeout(ctx, 5*time.Minute)
			defer cancel()
			preview, err := json.Marshal(map[string]any{"appMode": appMode, "appPreview": call.Preview, "sensitive": action.Effect == appaction.Sensitive})
			if err != nil {
				return "", "", err
			}
			approved, _, err := run.RequestApproval(waiting, rand.Text(), callID, action.ToolName, string(preview))
			if err != nil || !approved {
				return "", "", errors.New("Approval declined or expired. Action not executed. Do not retry.")
			}
		}
		// HTTP 请求可能已经结束，排队或审批期间也可能注销。只保留登录摘要。
		if ctx.Err() != nil || time.Now().Unix() >= input.LoginExpiry {
			return "", "", errors.New("Run cancelled or session expired.")
		}
		login, err := s.repository.AuthSession.SessionByDigest(ctx, input.LoginKey)
		if err != nil || login.ID != input.LoginUserID {
			return "", "", errors.New("Unable to confirm the current session.")
		}
		user, err := s.repository.User.GetByID(ctx, login.ID)
		if err != nil || user.Status != auth_domain.UserStatusActive || user.SessionVersion != login.Version {
			return "", "", errors.New("Session expired.")
		}
		if err := ctx.Err(); err != nil {
			return "", "", err
		}
		actor := appaction.Actor{UserID: login.ID, Files: availableFiles, Selections: selections, SessionKey: input.LoginKey}
		var result appaction.Result
		if owner, ok := owners[appMode]; ok {
			// The same tool frame must never execute twice, even on a replacement runtime stream.
			actor.RequestID = fmt.Sprintf("%x", sha256.Sum256([]byte("agent\x00"+run.RunID+"\x00"+callID)))
			result, err = action_service.Dispatch(ctx, s.repository, run.RunID, owner, action, call, actor)
		} else {
			actor.RequestID = rand.Text()
			result, err = call.Execute(ctx, actor)
		}
		if err != nil {
			for _, public := range []error{appaction.ErrAttachment, appaction.ErrArguments, appaction.ErrLocked, appaction.ErrConflict, appaction.ErrNotFound, appaction.ErrReplay, appaction.ErrUnknown} {
				if errors.Is(err, public) {
					return "", "", public
				}
			}
			if appMode == appaction.AppManagementMode || appMode == appaction.AppCreationMode || appMode == appaction.AppPublicationMode {
				return "", "", managementError(err)
			}
			if appMode == appaction.AppInspectionMode {
				return "", "", errors.New("App center query failed. This does not establish that records are empty.")
			}
			if appMode == appaction.SandboxInventoryMode {
				return "", "", errors.New("The workspace sandbox inventory could not be read.")
			}
			return "", "", errors.New("Application operation failed. Check the record in the original app.")
		}
		receipt, err := json.Marshal(result.Receipt)
		if err != nil {
			return "", "", err
		}
		data, err := json.Marshal(result.Data)
		if err != nil || len(data) > 48<<10 {
			if action.Effect == appaction.Read || action.Effect == appaction.Sensitive {
				return "", "", errors.New("Result unavailable. Narrow the query.")
			}
			// The operation already succeeded. A large response must not prompt a second mutation.
			return `{"completed":true,"resultOmitted":true}`, string(receipt), nil
		}
		return string(data), string(receipt), nil
	}
}
