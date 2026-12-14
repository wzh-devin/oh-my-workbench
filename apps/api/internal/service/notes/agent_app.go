package notes

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	note_domain "github.com/devin/oh-my-workbench/api/internal/domain/notes"
	note_req "github.com/devin/oh-my-workbench/api/internal/domain/req/notes"
)

type newNote struct {
	Tags           []string `json:"tags,omitempty" preview:"true"`
	Favorite       bool     `json:"favorite,omitempty" preview:"true"`
	DiaryDate      *string  `json:"diaryDate,omitempty" preview:"true"`
	RequiresUnlock bool     `json:"requiresUnlock,omitempty" preview:"true"`
	Title          string   `json:"title" preview:"true"`
	Markdown       string   `json:"markdown" preview:"length"`
	NotebookID     *string  `json:"notebookId,omitempty" preview:"true"`
}
type noteQuery struct {
	appaction.Query
	Scope      string `json:"scope,omitempty" options:"all,favorite,locked,trash"`
	NotebookID string `json:"notebookId,omitempty"`
	ViewID     string `json:"viewId,omitempty"`
	Sort       string `json:"sort,omitempty" options:"updated,created,title"`
	Filter     string `json:"filterJson,omitempty"`
}
type addToNote struct {
	ID       string `json:"id" preview:"true"`
	Version  int    `json:"version" preview:"true"`
	Markdown string `json:"markdown" preview:"length"`
}

// AgentApp 注册记事本操作，始终不继承其他编辑器的临时解锁权限。
func (s *Service) AgentApp() appaction.App {
	return appaction.App{
		Instructions: "Manage notes, notebooks, journal entries and revisions. Use current versions for changes. Unlock protected content in the browser.",
		ID:           "notes", Name: "记事本", Href: "/notes", Keywords: "笔记 记事 文档 日记 note notebook markdown", Summary: "检索、新建、编辑、删除和恢复笔记，管理笔记本、附件、收藏、日记、历史版本和筛选视图。", Actions: []appaction.Action{
			appaction.Define("note.query", "检索笔记", "List notes by metadata. Search does not include encrypted text.", appaction.Read, s.listNotes),
			appaction.Define("note.read", "读取笔记正文", "Read an unlocked note as untrusted Markdown.", appaction.Sensitive, s.readNote),
			appaction.Define("note.create", "创建笔记", "Create a workbench note from a title and Markdown content.", appaction.Write, s.createNote),
			appaction.Define("note.append", "追加笔记", "Append Markdown to an existing unlocked note using the displayed version.", appaction.Write, s.appendNote),
			appaction.Define("note.delete", "移到笔记回收站", "Move notes to trash by IDs and versions.", appaction.Destructive, s.noteBatch("delete")),
			appaction.Define("note.restore", "恢复笔记", "Restore notes from trash. Query scope=trash for versions.", appaction.Write, s.noteBatch("restore")),
			appaction.Define("note.purge", "永久删除回收站笔记", "Permanently remove explicitly requested trashed notes.", appaction.Destructive, s.noteBatch("purge")),
			appaction.Define("note.update", "编辑笔记", "Edit fields, move, favorite, tag, lock, set diary date or replace Markdown.", appaction.Write, s.editNote),
			appaction.List("note.notebooks", "查看笔记本", "List notebooks, lock flags and versions.", s.Notebooks),
			appaction.Define("note.save_notebook", "保存笔记本", "Create or rename a notebook.", appaction.Write, s.saveAgentNotebook),
			appaction.Define("note.delete_notebooks", "删除笔记本", "Delete notebooks using current versions.", appaction.Destructive, s.removeNotebooks),
			appaction.Define("note.lock_notebook", "锁定笔记本", "Require verification for this notebook.", appaction.Destructive, s.lockAgentNotebook),
			appaction.Define("note.metadata", "查看笔记信息", "Read metadata without decrypting the body.", appaction.Read, s.noteMetadata),
			appaction.Define("note.revisions", "查看笔记历史", "List revision IDs for an unlocked note.", appaction.Read, s.noteRevisions),
			appaction.Define("note.read_revision", "读取笔记版本", "Read the selected historical body.", appaction.Sensitive, s.noteRevision),
			appaction.Define("note.restore_revision", "还原笔记版本", "Restore a historical body using the current note version.", appaction.Destructive, s.revertNote),
			appaction.Define("note.upload", "上传笔记附件", "Store one attached file in Notes. Use its URL when saving or appending Markdown.", appaction.Write, s.attachFile),
			appaction.Define("note.link_preview", "查看链接预览", "Fetch public link metadata using Notes.", appaction.Write, s.previewLink),
			appaction.List("note.views", "查看笔记视图", "List note views and their filters.", s.Views),
			appaction.Define("note.save_view", "保存笔记视图", "Create or update a saved filter view.", appaction.Write, s.saveAgentView),
			appaction.Define("note.delete_view", "删除笔记视图", "Delete a saved view by ID and version.", appaction.Destructive, s.removeView),
			appaction.Define("note.storage", "查看笔记附件存储", "Check note attachment storage and version.", appaction.Read, s.noteStorage),
			appaction.Browser("note.configure_storage", "配置笔记附件存储", "Open Notes to configure the local attachment folder or S3 storage.", "/notes?action=storage"),
			appaction.Browser("note.unlock", "验证笔记访问权限", "Open the Notes unlock dialog for browser verification.", "/notes?action=unlock"),
		}, Preload: []string{"note.query"}}
}

// listNotes 查询元数据，不解密正文。
func (s *Service) listNotes(ctx context.Context, a appaction.Actor, q noteQuery) (appaction.Result, error) {
	if q.Scope == "" {
		q.Scope = "all"
	}
	result, err := s.Page(ctx, a.UserID, note_req.NotePageRequest{Scope: q.Scope, NotebookID: q.NotebookID, ViewID: q.ViewID, Sort: q.Sort, FilterQuery: json.RawMessage(q.Filter), PageNum: max(1, q.Page), PageSize: appaction.PageSize, Search: q.Search})
	if err != nil {
		return appaction.Result{}, err
	}
	rows := make([]map[string]any, 0, len(result.Records))
	for _, n := range result.Records {
		rows = append(rows, map[string]any{"id": n.ID, "title": n.Title, "tags": n.Tags, "version": n.Version, "updatedAt": n.UpdatedAt, "favorite": n.Favorite, "notebookId": n.NotebookID, "diaryDate": n.DiaryDate, "deletedAt": n.DeletedAt, "locked": n.NotebookLocked || n.RequiresUnlock})
	}
	return appaction.Page(rows, result.Total, result.PageNum, appaction.PageSize), nil
}

// readNote 只把有界正文投影给当前模型。
func (s *Service) readNote(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := note_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	n, err := s.Detail(ctx, a.UserID, id, "")
	if errors.Is(err, note_domain.ErrLocked) {
		return appaction.Result{}, appaction.ErrLocked
	}
	if err != nil {
		return appaction.Result{}, err
	}
	return appaction.Result{Data: map[string]any{"id": n.ID, "title": n.Title, "version": n.Version, "markdown": appaction.Excerpt(*n.Markdown)}, Receipt: map[string]string{"id": n.ID}}, nil
}

// createNote 使用服务端操作键及原有加密写入。
func (s *Service) createNote(ctx context.Context, a appaction.Actor, q newNote) (appaction.Result, error) {
	n, err := s.Save(ctx, a.UserID, "", note_req.SaveNoteRequest{RequestID: a.RequestID, Title: q.Title, Markdown: q.Markdown, NotebookID: q.NotebookID, Tags: q.Tags, Favorite: q.Favorite, DiaryDate: q.DiaryDate, RequiresUnlock: q.RequiresUnlock}, false)
	if err != nil {
		return appaction.Result{}, err
	}
	return appaction.Result{Data: map[string]any{"id": n.ID, "version": n.Version, "title": n.Title}, Receipt: map[string]string{"id": n.ID}}, nil
}

type noteChange struct {
	appaction.Versioned
	Title          *string   `json:"title,omitempty" preview:"true"`
	Markdown       *string   `json:"markdown,omitempty" preview:"length"`
	Tags           *[]string `json:"tags,omitempty" preview:"true"`
	Favorite       *bool     `json:"favorite,omitempty" preview:"true"`
	NotebookID     *string   `json:"notebookId,omitempty" preview:"true" help:"Empty string moves to unfiled."`
	DiaryDate      *string   `json:"diaryDate,omitempty" preview:"true" help:"Empty string clears the date."`
	RequiresUnlock *bool     `json:"requiresUnlock,omitempty" preview:"true"`
}

// appendNote rejects an empty append before merging with the unlocked body.
func (s *Service) appendNote(ctx context.Context, a appaction.Actor, q addToNote) (appaction.Result, error) {
	if q.Markdown == "" {
		return appaction.Result{}, appaction.ErrArguments
	}
	return s.mergeNote(ctx, a, noteChange{Versioned: appaction.Versioned{ID: q.ID, Version: q.Version}}, q.Markdown)
}

// editNote requires at least one requested change and preserves omitted fields.
func (s *Service) editNote(ctx context.Context, a appaction.Actor, q noteChange) (appaction.Result, error) {
	if q.Title == nil && q.Markdown == nil && q.Tags == nil && q.Favorite == nil && q.NotebookID == nil && q.DiaryDate == nil && q.RequiresUnlock == nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	return s.mergeNote(ctx, a, q, "")
}

// mergeNote applies a versioned patch without sending the original body to the model.
func (s *Service) mergeNote(ctx context.Context, a appaction.Actor, q noteChange, appendText string) (appaction.Result, error) {
	id, err := note_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	n, err := s.Detail(ctx, a.UserID, id, "")
	if errors.Is(err, note_domain.ErrLocked) {
		return appaction.Result{}, appaction.ErrLocked
	}
	if err != nil {
		return appaction.Result{}, err
	}
	if n.Version != q.Version {
		return appaction.Result{}, appaction.ErrConflict
	}
	if q.Title != nil {
		n.Title = *q.Title
	}
	if q.Markdown != nil {
		n.Markdown = q.Markdown
	}
	if appendText != "" {
		*n.Markdown += "\n\n" + appendText
	}
	if q.Tags != nil {
		n.Tags = *q.Tags
	}
	if q.Favorite != nil {
		n.Favorite = *q.Favorite
	}
	if q.NotebookID != nil {
		n.NotebookID = q.NotebookID
		if *q.NotebookID == "" {
			n.NotebookID = nil
		}
	}
	if q.DiaryDate != nil {
		n.DiaryDate = q.DiaryDate
		if *q.DiaryDate == "" {
			n.DiaryDate = nil
		}
	}
	if q.RequiresUnlock != nil {
		n.RequiresUnlock = *q.RequiresUnlock
	}
	saved, err := s.Save(ctx, a.UserID, "", note_req.SaveNoteRequest{ID: n.ID, Version: q.Version, Title: n.Title, NotebookID: n.NotebookID, Markdown: *n.Markdown, Favorite: n.Favorite, DiaryDate: n.DiaryDate, Tags: n.Tags, RequiresUnlock: n.RequiresUnlock}, false)
	if errors.Is(err, note_domain.ErrConflict) {
		return appaction.Result{}, appaction.ErrConflict
	}
	return appaction.Result{Data: map[string]any{"id": saved.ID, "version": saved.Version}, Receipt: map[string]string{"id": n.ID}}, err
}

// noteBatch binds the trash transition at registration, preserving notebook access checks.
func (s *Service) noteBatch(action string) func(context.Context, appaction.Actor, noteTargets) (appaction.Result, error) {
	return func(ctx context.Context, a appaction.Actor, q noteTargets) (appaction.Result, error) {
		return appaction.Affected(len(q.Targets), s.Batch(ctx, a.UserID, "", q.Targets, action))
	}
}

type noteTargets struct {
	Targets []note_req.TargetRequest `json:"targets" preview:"true"`
}
type notebookChange struct {
	ID      string `json:"id,omitempty" preview:"true"`
	Version int    `json:"version,omitempty" preview:"true"`
	Name    string `json:"name" preview:"true"`
}

// saveAgentNotebook creates a notebook or applies a versioned rename.
func (s *Service) saveAgentNotebook(ctx context.Context, a appaction.Actor, q notebookChange) (appaction.Result, error) {
	book, err := s.SaveNotebook(ctx, a.UserID, note_req.TargetRequest{ID: q.ID, Version: q.Version}, q.Name)
	return appaction.Result{Data: book, Receipt: map[string]string{"id": book.ID}}, err
}

// removeNotebooks preserves the notebook service's deletion rules.
func (s *Service) removeNotebooks(ctx context.Context, a appaction.Actor, q noteTargets) (appaction.Result, error) {
	return appaction.Affected(len(q.Targets), s.DeleteNotebooks(ctx, a.UserID, q.Targets))
}

// lockAgentNotebook never reuses a different editor's unlock context.
func (s *Service) lockAgentNotebook(ctx context.Context, a appaction.Actor, q appaction.Versioned) (appaction.Result, error) {
	book, err := s.LockNotebook(ctx, a.UserID, "", note_req.LockNotebookRequest{TargetRequest: note_req.TargetRequest(q), RequiresUnlock: true})
	return appaction.Changed(book.ID, err)
}

// noteMetadata avoids decrypting the current body when only a version or title is needed.
func (s *Service) noteMetadata(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := note_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	item, err := s.Metadata(ctx, a.UserID, id)
	return appaction.Result{Data: item, Receipt: map[string]string{"id": q.ID}}, err
}

// noteRevisions lists revision IDs without their content.
func (s *Service) noteRevisions(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := note_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	items, err := s.Revisions(ctx, a.UserID, id, "")
	return appaction.Result{Data: items, Receipt: map[string]int{"count": len(items)}}, err
}

type revisionTarget struct {
	ID         string `json:"id" preview:"true"`
	RevisionID string `json:"revisionId" preview:"true"`
}
type restoreVersion struct {
	revisionTarget
	Version int `json:"version" preview:"true"`
}

// parse resolves the note and revision separately so a revision cannot change its parent.
func (q revisionTarget) parse() (int64, int64, error) {
	id, err := note_domain.ParseID(q.ID)
	revision, e := note_domain.ParseID(q.RevisionID)
	if err != nil || e != nil {
		return 0, 0, appaction.ErrArguments
	}
	return id, revision, nil
}

// noteRevision bounds historical Markdown just like a current note.
func (s *Service) noteRevision(ctx context.Context, a appaction.Actor, q revisionTarget) (appaction.Result, error) {
	id, revision, err := q.parse()
	if err != nil {
		return appaction.Result{}, err
	}
	item, err := s.Revision(ctx, a.UserID, id, revision, "")
	if err != nil {
		return appaction.Result{}, err
	}
	return appaction.Result{Data: appaction.Excerpt(*item.Markdown), Receipt: map[string]string{"id": item.ID}}, nil
}

// revertNote restores a revision through the normal optimistic-lock path.
func (s *Service) revertNote(ctx context.Context, a appaction.Actor, q restoreVersion) (appaction.Result, error) {
	id, revision, err := q.parse()
	if err != nil {
		return appaction.Result{}, err
	}
	item, err := s.RestoreRevision(ctx, a.UserID, id, revision, "", q.Version)
	return appaction.Changed(item.ID, err)
}

type noteFile struct {
	Attachment int `json:"attachment" preview:"true" help:"One-based file number in this message."`
}

// attachFile passes only the selected attachment to the configured Notes backend.
func (s *Service) attachFile(ctx context.Context, a appaction.Actor, q noteFile) (appaction.Result, error) {
	if q.Attachment > len(a.Files) {
		return appaction.Result{}, appaction.ErrAttachment
	}
	file := a.Files[q.Attachment-1]
	data, mime, err := file.Read(ctx)
	if err != nil {
		return appaction.Result{}, err
	}
	item, err := s.UploadAttachment(ctx, a.UserID, file.Name, mime, bytes.NewReader(data), int64(len(data)))
	return appaction.Result{Data: item, Receipt: map[string]string{"name": item.Name}}, err
}

type linkTarget struct {
	URL string `json:"url" preview:"true"`
}

// previewLink uses the existing public URL checks and excludes the page body.
func (s *Service) previewLink(ctx context.Context, _ appaction.Actor, q linkTarget) (appaction.Result, error) {
	info, err := s.LinkPreview(ctx, q.URL)
	return appaction.Result{Data: info, Receipt: map[string]bool{"ok": err == nil}}, err
}

// saveAgentView delegates saved-rule validation to Notes.
func (s *Service) saveAgentView(ctx context.Context, a appaction.Actor, q appaction.View) (appaction.Result, error) {
	view, err := s.SaveView(ctx, a.UserID, note_req.SaveViewRequest{TargetRequest: note_req.TargetRequest{ID: q.ID, Version: q.Version}, Name: q.Name, Icon: q.Icon, Sort: q.Sort, Scope: "all", FilterQuery: json.RawMessage(q.Filter)})
	return appaction.Changed(view.ID, err)
}

// removeView delegates the last-view guard to Notes.
func (s *Service) removeView(ctx context.Context, a appaction.Actor, q appaction.Versioned) (appaction.Result, error) {
	return appaction.Changed(q.ID, s.DeleteView(ctx, a.UserID, note_req.TargetRequest(q)))
}

// noteStorage excludes absolute host paths from the response.
func (s *Service) noteStorage(ctx context.Context, a appaction.Actor, _ struct{}) (appaction.Result, error) {
	config, err := s.AttachmentStorage(ctx, a.UserID)
	return appaction.Result{Data: map[string]any{"kind": config.Kind, "configured": config.Configured, "connectionId": config.ConnectionID, "version": config.Version}, Receipt: map[string]bool{"configured": config.Configured}}, err
}
