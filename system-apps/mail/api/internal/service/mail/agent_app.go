package mail

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"

	"github.com/devin/oh-my-workbench-mail/api/internal/domain/appaction"
	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	mail_req "github.com/devin/oh-my-workbench-mail/api/internal/domain/req/mail"
)

type messageChange struct {
	ID       string `json:"id" preview:"true"`
	Version  int    `json:"version" preview:"true"`
	Read     *bool  `json:"read,omitempty" preview:"true"`
	Starred  *bool  `json:"starred,omitempty" preview:"true"`
	Archived *bool  `json:"archived,omitempty" preview:"true"`
}

// Actions declares the operations exported by this deployment.
func (s *Service) Actions() []appaction.Action {
	actions := []appaction.Action{
		appaction.Define("mail.activity", "工作台动态与通知", "Read recent activity, connection health and summary counts. Excludes file and message bodies.", appaction.Read, s.activity),
		appaction.Define("mail.query", "搜索邮件", "Search inbox or archived mail by account, filters or keywords. No message bodies.", appaction.Read, s.messageList),
		appaction.Define("mail.read", "读取邮件正文", "Read the selected email.", appaction.Sensitive, s.messageBody),
		appaction.Define("mail.update", "更新邮件状态", "Change local read, starred or archived flags for a message by id and current version. Does not change the remote mailbox.", appaction.Write, s.messageFlags),
		appaction.Define("mail.accounts", "查看邮箱账号", "List accounts and unread counts without credentials.", appaction.Read, s.accountList),
		appaction.Define("mail.bulk", "批量更新邮件", "Mark all matching messages read, or archive read messages. Applies to every match, not only one page. Local only.", appaction.Destructive, s.bulkUpdate),
		appaction.Define("mail.sync", "同步邮件", "Enqueue a mailbox sync by account ID.", appaction.Write, s.syncAccount),
		appaction.Define("mail.sync_job", "查看同步进度", "Check the status of a mail sync job by ID.", appaction.Read, s.jobStatus),
		appaction.Define("mail.download", "下载邮件附件", "Offer a browser download using an attachment ID from mail.read.", appaction.Read, s.downloadFile),
		appaction.Define("mail.update_account", "设置邮箱账号", "Rename or enable a mailbox or change per-account notifications. Existing accounts only.", appaction.Write, s.editAccount),
		appaction.Define("mail.notifications", "查看邮件通知", "List unread mail notifications.", appaction.Read, s.notificationList),
		appaction.Define("mail.read_notifications", "标记邮件通知已读", "Mark selected notifications read, or explicitly set all.", appaction.Write, s.acknowledge),
		appaction.ReadValue("mail.preferences", "查看邮件通知设置", "Check the current mail notification preference.", s.NotificationPreferences),
		appaction.Define("mail.set_notifications", "设置邮件通知", "Enable or disable mail notifications on the workbench.", appaction.Write, s.notificationSetting),
		appaction.Browser("mail.configure", "配置邮箱账号", "Open the mailbox account editor for adding accounts or changing credentials.", "/?view=accounts"),
		appaction.Browser("mail.push", "管理浏览器推送", "Open notification settings for browser push permissions and subscriptions.", "/?view=notifications"),
	}
	for i := range actions {
		if actions[i].Mode == "mail.activity" {
			actions[i].Capability = actions[i].Mode
			actions[i].MaxResultBytes = 524288
		}
		actions[i].Preload = actions[i].Mode == "mail.query"
	}
	return actions
}

// messageList 保留标题和关联标识，不传输正文及账户凭据。
func (s *Service) messageList(ctx context.Context, a appaction.Actor, q mailQuery) (appaction.Result, error) {
	page, err := s.Query(ctx, a.UserID, mail_req.MessagePageRequest{Page: max(1, q.Page), PageSize: appaction.PageSize, SearchText: q.Search, Archived: q.Archived, AccountID: q.AccountID, Sort: q.Sort, FilterQuery: json.RawMessage(q.Filter)})
	if err != nil {
		return appaction.Result{}, err
	}
	rows := make([]map[string]any, 0, len(page.Messages))
	for _, m := range page.Messages {
		id := strconv.FormatInt(m.ID, 10)
		rows = append(rows, map[string]any{"id": id, "subject": m.Subject, "sender": m.Sender, "receivedAt": m.ReceivedAt, "version": m.Version, "read": m.IsRead, "starred": m.IsStarred, "archived": m.IsArchived, "attachments": m.AttachmentCount, "href": "/?message=" + id})
	}
	return appaction.Page(rows, page.Total, max(1, q.Page), appaction.PageSize), nil
}

// messageBody 仅提供受限的纯文本，不将 HTML 或正文写入工具历史。
func (s *Service) messageBody(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := mail_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	m, err := s.OpenMessage(ctx, a.UserID, id)
	if err != nil {
		return appaction.Result{}, err
	}
	if m.BodyText == nil {
		return appaction.Result{}, mail_domain.ErrUnavailable
	}
	return appaction.Result{Data: map[string]any{"id": q.ID, "subject": m.Subject, "text": appaction.Excerpt(*m.BodyText), "attachments": m.Attachments, "version": m.Version}, Receipt: map[string]string{"id": q.ID}}, nil
}

// messageFlags 复用本地状态更新和订阅通知。
func (s *Service) messageFlags(ctx context.Context, a appaction.Actor, q messageChange) (appaction.Result, error) {
	id, err := mail_domain.ParseID(q.ID)
	if err != nil || q.Read == nil && q.Starred == nil && q.Archived == nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	m, err := s.ChangeMessage(ctx, a.UserID, id, mail_req.UpdateMessageRequest{Version: q.Version, Read: q.Read, Starred: q.Starred, Archived: q.Archived})
	if errors.Is(err, mail_domain.ErrConflict) {
		return appaction.Result{}, appaction.ErrConflict
	}
	if err != nil {
		return appaction.Result{}, err
	}
	return appaction.Result{Data: map[string]any{"id": q.ID, "version": m.Version, "read": m.IsRead, "starred": m.IsStarred, "archived": m.IsArchived}, Receipt: map[string]string{"id": q.ID}}, nil
}

type messageScope struct {
	AccountID string `json:"accountId,omitempty" preview:"true"`
	Search    string `json:"search,omitempty" preview:"true"`
	Archived  bool   `json:"archived,omitempty" preview:"true"`
	Filter    string `json:"filterJson,omitempty" preview:"true" help:"Optional serialized workbench filter."`
}
type mailQuery struct {
	messageScope
	Sort string `json:"sort,omitempty" options:"newest,oldest,subject"`
	Page int    `json:"page,omitempty"`
}
type bulkQuery struct {
	messageScope
	Action string `json:"action" options:"read,archive-read" preview:"true"`
}

// bulkUpdate uses the same filter scope as search and affects only local mailbox state.
func (s *Service) bulkUpdate(ctx context.Context, a appaction.Actor, q bulkQuery) (appaction.Result, error) {
	result, err := s.BulkMessages(ctx, a.UserID, mail_req.BulkMessagesRequest{MessagePageRequest: mail_req.MessagePageRequest{AccountID: q.AccountID, SearchText: q.Search, Archived: q.Archived, FilterQuery: json.RawMessage(q.Filter)}, Action: q.Action})
	return appaction.Result{Data: result, Receipt: map[string]any{"affected": result.Affected}}, err
}

// accountList publishes account metadata without transport details or diagnostic strings.
func (s *Service) accountList(ctx context.Context, a appaction.Actor, _ struct{}) (appaction.Result, error) {
	accounts, err := s.Accounts(ctx, a.UserID)
	if err != nil {
		return appaction.Result{}, err
	}
	rows := make([]map[string]any, 0, len(accounts))
	for _, account := range accounts {
		rows = append(rows, map[string]any{"id": strconv.FormatInt(account.ID, 10), "name": account.Name, "email": account.Email, "status": account.Status, "version": account.Version, "enabled": account.Enabled, "notifyEnabled": account.NotifyEnabled, "unread": account.Unread, "total": account.Total})
	}
	return appaction.Result{Data: rows, Receipt: map[string]int{"count": len(rows)}}, nil
}

type accountChange struct {
	appaction.Versioned
	Name          string `json:"name" preview:"true"`
	Enabled       *bool  `json:"enabled,omitempty" preview:"true"`
	NotifyEnabled *bool  `json:"notifyEnabled,omitempty" preview:"true"`
}

// editAccount preserves the stored credential and disallows changing the provider through the model.
func (s *Service) editAccount(ctx context.Context, a appaction.Actor, q accountChange) (appaction.Result, error) {
	id, err := mail_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	item, err := s.SaveAccount(ctx, a.UserID, id, mail_req.SaveAccountRequest{Version: q.Version, Name: q.Name, Enabled: q.Enabled, NotifyEnabled: q.NotifyEnabled})
	return appaction.Changed(strconv.FormatInt(item.ID, 10), err)
}

// syncAccount reports the queued job rather than assuming synchronization finished.
func (s *Service) syncAccount(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := mail_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	job, err := s.Sync(ctx, a.UserID, id)
	data := map[string]any{"id": strconv.FormatInt(job.ID, 10), "status": job.Status}
	return appaction.Result{Data: data, Receipt: data}, err
}

// jobStatus omits raw IMAP diagnostics and credentials.
func (s *Service) jobStatus(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := mail_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	job, err := s.Job(ctx, a.UserID, id)
	data := map[string]any{"id": q.ID, "status": job.Status, "processed": job.ProcessedCount}
	return appaction.Result{Data: data, Receipt: data}, err
}

// downloadFile leaves authenticated streaming and file handling to the browser.
func (s *Service) downloadFile(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := mail_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	attachment, err := s.repository.MailAttachment.Attachment(ctx, a.UserID, id)
	if err != nil {
		return appaction.Result{}, err
	}
	return appaction.Open("/api/mail/attachments/"+strconv.FormatInt(attachment.ID, 10)+"/download", attachment.Filename), nil
}

type notificationCursor struct {
	Before string `json:"before,omitempty"`
}

// notificationList preserves the cursor used by the native inbox.
func (s *Service) notificationList(ctx context.Context, a appaction.Actor, q notificationCursor) (appaction.Result, error) {
	var before int64
	if q.Before != "" {
		id, err := mail_domain.ParseID(q.Before)
		if err != nil {
			return appaction.Result{}, appaction.ErrArguments
		}
		before = id
	}
	items, err := s.Notifications(ctx, a.UserID, before)
	return appaction.Result{Data: items, Receipt: map[string]int{"count": len(items)}}, err
}

type alertTargets struct {
	IDs []string `json:"ids,omitempty" preview:"true"`
	All bool     `json:"all,omitempty" preview:"true"`
}

// acknowledge requires a specific selection or an explicit all-notifications command.
func (s *Service) acknowledge(ctx context.Context, a appaction.Actor, q alertTargets) (appaction.Result, error) {
	if q.All == (len(q.IDs) > 0) || len(q.IDs) > 200 {
		return appaction.Result{}, appaction.ErrArguments
	}
	ids := make([]int64, 0, len(q.IDs))
	for _, raw := range q.IDs {
		id, err := mail_domain.ParseID(raw)
		if err != nil {
			return appaction.Result{}, appaction.ErrArguments
		}
		ids = append(ids, id)
	}
	err := s.ReadNotifications(ctx, a.UserID, ids, q.All)
	data := map[string]any{"all": q.All, "requested": len(ids)}
	return appaction.Result{Data: data, Receipt: data}, err
}

type alertSetting struct {
	Enabled bool `json:"enabled" preview:"true"`
}

// notificationSetting changes the app preference, leaving device permission to the browser.
func (s *Service) notificationSetting(ctx context.Context, a appaction.Actor, q alertSetting) (appaction.Result, error) {
	err := s.SetNotifications(ctx, a.UserID, q.Enabled)
	data := map[string]bool{"enabled": q.Enabled}
	return appaction.Result{Data: data, Receipt: data}, err
}

// activity projects only display fields. The workbench derives links from the authorized installation.
func (s *Service) activity(ctx context.Context, a appaction.Actor, _ struct{}) (appaction.Result, error) {
	snapshot, err := s.Overview(ctx, a.UserID)
	if err != nil {
		return appaction.Result{}, err
	}
	names := map[int64]string{}
	issues := []map[string]any{}
	entries := []map[string]any{}
	healthy := 0

	for _, c := range snapshot.Accounts {
		names[c.ID] = c.Name
		if c.Status == "connected" {
			healthy++
		}
		if c.Status == "error" {
			issues = append(issues, map[string]any{"id": strconv.FormatInt(c.ID, 10), "name": c.Name, "source": c.Email, "version": c.Version, "timestamp": c.UpdatedAt})
		}
	}
	for _, e := range snapshot.Messages {
		status := "未读"
		if e.IsRead {
			status = "已读"
		}
		entries = append(entries, map[string]any{"id": strconv.FormatInt(e.ID, 10), "title": e.Subject, "source": names[e.AccountID], "timestamp": e.ReceivedAt, "version": e.Version, "status": status})
	}
	notices := []map[string]any{}
	if snapshot.NotificationsEnabled {
		for _, n := range snapshot.Notifications {
			notices = append(notices, map[string]any{"id": strconv.FormatInt(n.ID, 10), "message": strconv.FormatInt(n.MessageID, 10), "title": n.Subject, "timestamp": n.CreatedAt})
		}
	}
	return appaction.Result{Data: map[string]any{"entries": entries, "issues": issues, "healthy": healthy, "notices": notices, "mail": map[string]any{"accountCount": len(names), "total": snapshot.Total, "unread": snapshot.Unread, "daily": snapshot.Daily}}}, nil
}
