package chat

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	plugin_domain "github.com/devin/oh-my-workbench/api/internal/domain/plugin"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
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
	seen := map[string]bool{appaction.LoadMode: true}
	for _, app := range apps {
		if app.Lifetime == nil || plugin_domain.IsExtensionID(app.ID) || strings.HasPrefix(app.ID, appaction.InstalledPrefix) || !valid.MatchString(app.ID) || app.Name == "" || app.Summary == "" || app.Instructions == "" || !validHref.MatchString(app.Href) || len(app.Actions) == 0 || seen[app.ID] || seen[app.Href] {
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

// resolveApps 只信任服务端的应用名称和用途，并兼容旧版精确站内链接。外部技能与 MCP 只能按当前可用的 ID 引用。
func (s *Service) resolveApps(ctx context.Context, attachments []agent_req.MessageAttachmentRequest) error {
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
		found := false
		for _, app := range s.Apps() {
			if (ref.Kind == agent_domain.AttachmentKindApp && ref.AppID == app.ID) || (ref.Kind == agent_domain.AttachmentKindPage && ref.Href == app.Href) {
				ref.AppID, ref.Name, ref.Href = app.ID, app.Name, app.Href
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

// rememberApps persists only structured, server-resolved user references, including those from older chats.
func rememberApps(session *repository.AgentSession, messages []agent_dto.ContextMessage) (map[string]bool, error) {
	config, err := jsonconfig.Parse(session.Config)
	if err != nil {
		return nil, err
	}
	const appIDsKey = "appIds"
	var ids []string
	if raw, exists := config[appIDsKey]; exists {
		if err := json.Unmarshal(raw, &ids); err != nil {
			return nil, err
		}
		// Once backfilled, only the new message can add an app. History trimming never removes one.
		messages = messages[len(messages)-1:]
	}
	selected := make(map[string]bool, len(ids))
	for _, id := range ids {
		selected[id] = true
	}
	previous := len(ids)
	for _, message := range messages {
		if message.Role != agent_domain.MessageRoleUser {
			continue
		}
		for _, part := range message.Parts {
			if part.AppID != "" && !selected[part.AppID] {
				selected[part.AppID] = true
				ids = append(ids, part.AppID)
			}
		}
	}
	if len(ids) > previous {
		config[appIDsKey], err = json.Marshal(ids)
		if err != nil {
			return nil, err
		}
		session.Config, err = jsonconfig.Marshal(config)
	}
	return selected, err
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

// bindAppTools rebuilds the executable policy for this run, never from model text: the applications the session
// referenced, every installed skill and every available MCP server. Apps, skills and MCP servers reach the model
// through separate manifests, but each action runs through the same grant, approval and execution path below.
func (s *Service) bindAppTools(run *agent_dto.RunInput, input agent_req.SendMessageRequest, skills []appaction.Skill, servers []appaction.MCPServer, selected map[string]bool) {
	// 模型的能力声明独立于实测记录，实际应用权限仍按本次会话授权计算。
	enabled := slices.Contains(run.Model.Checks, agent_domain.ModelCheckTools)
	if run.Model.ToolCalling != nil {
		enabled = *run.Model.ToolCalling
	}
	if !enabled {
		return
	}
	actions := map[string]appaction.Action{}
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
		if lifetime == nil || !selected[app.ID] {
			continue
		}
		manifest := agent_dto.AppManifest{AppID: app.ID, Instructions: app.Instructions}
		for _, action := range app.Actions {
			if run.PlanMode && action.Effect != appaction.Read {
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
		call, err := action.Bind(raw)
		if err != nil {
			return "", "", err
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
