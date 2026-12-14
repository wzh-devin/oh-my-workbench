package assets

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	asset_domain "github.com/devin/oh-my-workbench/api/internal/domain/assets"
	asset_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/assets"
	asset_req "github.com/devin/oh-my-workbench/api/internal/domain/req/assets"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

const (
	uploadReceipt            = "asset_upload"
	uploadAwaitingFile       = "awaiting_file_selection"
	uploadChooseStorage      = "choose_storage"
	uploadStorageUnavailable = "storage_unavailable"
	uploadNameConflict       = "name_conflict"
	// assetPageSize keeps a folder listing to one call for typical folders while staying far below the 48 KiB result cap.
	assetPageSize = 50
	// overviewFolders bounds the folder tree in asset.overview; deeper browsing uses asset.query with parentId.
	overviewFolders = 100
)

type assetQuery struct {
	Trash        bool    `json:"trash,omitempty" help:"Only recycle bin entries."`
	ViewID       string  `json:"viewId,omitempty"`
	Sort         string  `json:"sort,omitempty"`
	Filter       string  `json:"filterJson,omitempty" help:"Optional serialized filter rule from a saved view."`
	Search       string  `json:"search,omitempty" help:"Search file and folder names. Omit to list a directory."`
	ConnectionID string  `json:"connectionId,omitempty"`
	ParentID     *string `json:"parentId,omitempty"`
	Page         int     `json:"page,omitempty"`
}

type uploadTarget struct {
	Attachment   int    `json:"attachment,omitempty" help:"One-based number in the latest pending file batch. Omit for one file." preview:"true"`
	ConnectionID string `json:"connectionId,omitempty" help:"Enabled storage ID. Omit only if there is exactly one." preview:"true"`
	ParentID     string `json:"parentId,omitempty" help:"Existing folder ID. Omit for root." preview:"true"`
}

type folderInput struct {
	ConnectionID string  `json:"connectionId" preview:"true"`
	ParentID     *string `json:"parentId,omitempty" preview:"true"`
	Name         string  `json:"name" preview:"true"`
}
type entryChange struct {
	ID      string  `json:"id" preview:"true"`
	Version int     `json:"version" preview:"true"`
	Name    *string `json:"name,omitempty" preview:"true"`
	Starred *bool   `json:"starred,omitempty" preview:"true"`
}

// AgentApp 声明资产目录与传输入口，浏览器选择的文件不会经过模型。
func (s *Service) AgentApp() appaction.App {
	return appaction.App{
		Instructions: "Manage stored files and folders. Load asset.select for batches and asset.delete for trash before use. For uploads use asset.upload with {} for the default destination. An attachment supplies its schema; otherwise load it first. Never supply paths or bytes. A verified completed upload is final. Report its result directly without a follow-up query unless the user requested one.",
		ID:           "assets", Name: "资产", Href: "/assets", Keywords: "附件 文件 网盘 上传 下载 存储 目录 文件夹 文件库 upload storage files folders assets", Summary: "上传、下载、查找、移动、复制、删除和恢复文件或目录，管理回收站、视图、存储和传输任务。可直接转存对话中待上传的附件。", Actions: []appaction.Action{
			appaction.Define("asset.overview", "资产概览", "Answer what the user has in one call: file totals per store, the folder tree and the first page of root entries. Use asset.query with parentId to open a folder.", appaction.Read, s.overview),
			appaction.Define("asset.query", "查找资产", "Find files and folders by name or list a folder. Search before choosing an upload folder.", appaction.Read, s.listEntries),
			appaction.Define("asset.storage", "查看资产存储", "List enabled asset stores and IDs without credentials.", appaction.Read, s.listStores),
			appaction.Define("asset.upload", "上传到资产库", "Transfer a pending attachment from this or a previous turn. Use {} for one file in the default root. Opens a picker if none is pending. A completed result includes verified file metadata and destination. Use it as confirmation; do not re-upload or query to confirm.", appaction.Upload, s.uploadFiles),
			appaction.Define("asset.select", "选择一批资产", "Select up to 200 files by folder, suffix, size or name for one batch action. Use selectionId instead of copying IDs. Default files only.", appaction.Read, s.selectEntries),
			s.batchAction(assetTrash, "asset.delete", "移到资产回收站", "Delete files or folders by moving to trash. Use for ordinary deletion or cleanup, including batches."),
			s.batchAction(assetRestore, "asset.restore", "恢复回收站资产", "Restore files or folders from trash. Query trash=true for versions."),
			s.batchAction(assetPurge, "asset.purge", "永久删除回收站资产", "Permanently erase only explicitly requested trash entries. Never use for ordinary deletion."),
			s.batchAction(assetMove, "asset.move", "移动资产", "Move files or folders within one store. Supply destination connectionId and optional parentId."),
			s.batchAction(assetCopy, "asset.copy", "复制资产", "Copy files or folders within one store. Supply destination connectionId and optional parentId."),
			s.batchAction(assetStar, "asset.star", "批量收藏资产", "Set starred for files or folders."),
			appaction.Define("asset.mkdir", "创建资产目录", "Create a folder in the selected store and optional parent folder.", appaction.Write, s.createFolder),
			appaction.Define("asset.update", "更新资产", "Rename or star a file or folder using its current version.", appaction.Write, s.changeEntry),
			appaction.Define("asset.detail", "查看资产详情", "Inspect one entry by ID, including current version and size.", appaction.Read, s.entryInfo),
			appaction.Define("asset.download", "下载资产", "Offer an authenticated browser download of a file. User must click the link.", appaction.Read, s.downloadEntry),
			appaction.Define("asset.preview", "预览资产", "Open file preview in the Assets viewer. The browser handles conversion and access.", appaction.Read, s.previewEntry),
			appaction.List("asset.views", "查看资产视图", "List saved asset views, their IDs, filters and versions.", s.Views),
			appaction.ReadValue("asset.statistics", "统计资产", "Summarize asset counts and sizes across stores.", s.Statistics),
			appaction.Define("asset.directories", "列出资产目录", "List folders and parent IDs across storage connections.", appaction.Read, s.folders),
			appaction.Define("asset.save_view", "保存资产视图", "Create or update a saved asset view.", appaction.Write, s.saveAgentView),
			appaction.Define("asset.delete_views", "删除资产视图", "Delete saved views by ID and version.", appaction.Destructive, s.removeViews),
			appaction.Define("asset.uploads", "查看资产上传进度", "List upload queue or check a single upload ID.", appaction.Read, s.transfers),
			appaction.Define("asset.control_upload", "管理上传任务", "Pause, resume or cancel an upload. Resume may require the original file in the browser.", appaction.Write, s.controlTransfer),
			appaction.Define("asset.operation", "查看资产操作进度", "Check batch status by operation ID.", appaction.Read, s.operationStatus),
			appaction.Define("asset.thumbnail", "重新生成缩略图", "Request thumbnail generation for a file.", appaction.Write, s.makeThumbnail),
			appaction.Define("asset.lock", "设置资产锁", "Lock or remove lock on one entry or storage. Removing requires an existing verified unlock session.", appaction.Destructive, s.setAssetLock),
			appaction.Define("asset.test_storage", "测试资产连接", "Run the existing connectivity check for a store.", appaction.Write, s.checkStorage),
			appaction.Define("asset.import", "导入资产元数据", "Import an attached asset metadata JSON file. Use the one-based attachment number.", appaction.Write, s.importFile),
			appaction.Browser("asset.configure", "管理存储连接", "Open the native connection editor for endpoints and credentials. Do not request secrets.", "/assets?view=connections"),
			appaction.Browser("asset.unlock", "验证资产访问权限", "Open Assets to verify a password or passkey in the browser.", "/assets"),
		}, Preload: []string{"asset.overview", "asset.query", "asset.detail"}}
}

// listEntries 只取目录元数据，ID 以十进制字符串跨语言传输。
func (s *Service) listEntries(ctx context.Context, a appaction.Actor, q assetQuery) (appaction.Result, error) {
	page, err := s.Query(ctx, a.UserID, asset_req.EntryPageRequest{ConnectionID: q.ConnectionID, ParentID: q.ParentID, Page: max(1, q.Page) - 1, PageSize: assetPageSize, Search: q.Search, Trash: q.Trash, ViewID: q.ViewID, Sort: q.Sort, FilterQuery: json.RawMessage(q.Filter)})
	if err != nil {
		return appaction.Result{}, err
	}
	rows := make([]map[string]any, 0, len(page.Entries))
	for _, e := range page.Entries {
		rows = append(rows, entryMetadata(e))
	}
	return appaction.Page(rows, page.Total, max(1, q.Page), assetPageSize), nil
}

// overview gathers stores, folders and root entries so a general question about the library needs one model call.
func (s *Service) overview(ctx context.Context, a appaction.Actor, _ struct{}) (appaction.Result, error) {
	stores, err := s.Connections(ctx, a.UserID)
	if err != nil {
		return appaction.Result{}, err
	}
	stats, err := s.Statistics(ctx, a.UserID)
	if err != nil {
		return appaction.Result{}, err
	}
	folders, err := s.Directories(ctx, a.UserID)
	if err != nil {
		return appaction.Result{}, err
	}
	// No parent, search or filter lists the root level of every store.
	root, err := s.Query(ctx, a.UserID, asset_req.EntryPageRequest{PageSize: assetPageSize})
	if err != nil {
		return appaction.Result{}, err
	}
	counts := map[int64]asset_dto.ConnectionStats{}
	for _, item := range stats.Storage {
		counts[item.ID] = item
	}
	storeRows := []map[string]any{}
	for _, store := range stores {
		if !store.Enabled {
			continue
		}
		row := map[string]any{"id": asset_domain.FormatID(store.ID), "name": store.Name, "files": counts[store.ID].Total, "size": counts[store.ID].Size}
		if store.Locked {
			row["locked"] = true
		}
		storeRows = append(storeRows, row)
	}
	folderRows := make([]map[string]any, 0, min(len(folders), overviewFolders))
	for _, folder := range folders[:min(len(folders), overviewFolders)] {
		row := map[string]any{"id": asset_domain.FormatID(folder.ID), "connectionId": asset_domain.FormatID(folder.ConnectionID), "name": folder.Name}
		if folder.ParentID != nil {
			row["parentId"] = asset_domain.FormatID(*folder.ParentID)
		}
		if folder.Locked || folder.InheritedLocked {
			row["locked"] = true
		}
		folderRows = append(folderRows, row)
	}
	rootRows := make([]map[string]any, 0, len(root.Entries))
	for _, e := range root.Entries {
		rootRows = append(rootRows, entryMetadata(e))
	}
	data := map[string]any{
		"files": stats.Total, "size": stats.Size, "images": stats.Images, "documents": stats.Documents,
		"stores": storeRows, "folders": folderRows, "folderTotal": len(folders),
		"root": map[string]any{"records": rootRows, "total": root.Total, "hasMore": int64(len(rootRows)) < root.Total},
	}
	return appaction.Result{Data: data, Receipt: map[string]int64{"stores": int64(len(storeRows)), "folders": int64(len(folders)), "files": stats.Total}}, nil
}

// listStores 隔离连接凭据、地址和内部对象名。
func (s *Service) listStores(ctx context.Context, a appaction.Actor, _ struct{}) (appaction.Result, error) {
	stores, err := s.Connections(ctx, a.UserID)
	if err != nil {
		return appaction.Result{}, err
	}
	rows := []map[string]any{}
	for _, store := range stores {
		if store.Enabled {
			rows = append(rows, map[string]any{"id": asset_domain.FormatID(store.ID), "name": store.Name, "locked": store.Locked, "version": store.Version})
		}
	}
	return appaction.Result{Data: rows, Receipt: map[string]int{"count": len(rows)}}, nil
}

// uploadFiles resolves the destination, transferring a pending conversation file or offering the native picker.
func (s *Service) uploadFiles(ctx context.Context, a appaction.Actor, q uploadTarget) (appaction.Result, error) {
	stores, err := s.Connections(ctx, a.UserID)
	if err != nil {
		return appaction.Result{}, err
	}
	var storeID string
	var locked bool
	var path []string
	for _, store := range stores {
		if !store.Enabled || q.ConnectionID != "" && asset_domain.FormatID(store.ID) != q.ConnectionID {
			continue
		}
		if storeID != "" {
			return appaction.Result{Data: "Multiple stores. Ask the user to select one.", Receipt: map[string]string{"status": uploadChooseStorage}}, nil
		}
		storeID = asset_domain.FormatID(store.ID)
		locked = store.Locked
		path = []string{store.Name}
	}
	if storeID == "" {
		return appaction.Result{Data: "No matching enabled storage. Ask the user to configure or select one in Assets.", Receipt: map[string]string{"status": uploadStorageUnavailable}}, nil
	}
	if locked {
		return appaction.Result{}, appaction.ErrLocked
	}
	if q.ParentID != "" {
		parent, err := asset_domain.ParseID(q.ParentID)
		if err != nil {
			return appaction.Result{}, appaction.ErrArguments
		}
		folders, err := s.Directories(ctx, a.UserID)
		if err != nil {
			return appaction.Result{}, err
		}
		index := map[int64]int{}
		for idx, f := range folders {
			if asset_domain.FormatID(f.ConnectionID) == storeID {
				index[f.ID] = idx
			}
		}
		for parent != 0 {
			idx, ok := index[parent]
			if !ok {
				return appaction.Result{}, appaction.ErrNotFound
			}
			f := folders[idx]
			if f.Locked || f.InheritedLocked {
				return appaction.Result{}, appaction.ErrLocked
			}
			path = append(path, f.Name)
			if f.ParentID == nil {
				break
			}
			delete(index, parent)
			parent = *f.ParentID
		}
		slices.Reverse(path[1:])
	}
	if len(a.Files) > 0 {
		if q.Attachment == 0 && len(a.Files) > 1 {
			return appaction.Result{Data: "Specify the file number in the latest pending batch. Use one call per requested file.", Receipt: map[string]int{"attachments": len(a.Files)}}, nil
		}
		if q.Attachment > len(a.Files) {
			return appaction.Result{}, appaction.ErrArguments
		}
		return s.importAttachment(ctx, a.UserID, storeID, q.ParentID, path, a.Files[max(q.Attachment, 1)-1])
	}
	if q.Attachment != 0 {
		return appaction.Result{}, appaction.ErrAttachment
	}
	target := strings.Join(path, " / ")
	receipt := map[string]string{"kind": uploadReceipt, "connectionId": storeID, "parentId": q.ParentID, "target": target}
	return appaction.Result{Data: map[string]string{"status": uploadAwaitingFile, "target": target}, Receipt: receipt}, nil
}

// importAttachment 复用分片、去重和校验流程，只有发布资产条目后才报告成功。
func (s *Service) importAttachment(ctx context.Context, userID int64, storeID, folderID string, path []string, file appaction.Attachment) (appaction.Result, error) {
	data, mime, err := file.Read(ctx)
	if err != nil {
		return appaction.Result{}, err
	}
	sum := sha256.Sum256(data)
	input := asset_req.InitUploadRequest{ConnectionID: storeID, Name: file.Name, ContentType: mime, Size: int64(len(data)), SHA256: hex.EncodeToString(sum[:]), RequestKey: file.Key}
	if folderID != "" {
		input.ParentID = &folderID
	}
	u, err := s.InitUpload(ctx, userID, input)
	var conflict *asset_domain.UploadNameConflict
	if errors.As(err, &conflict) {
		// 同名文件沿用资产库建议名称，保留原文件。
		input.Name = conflict.SuggestedName
		u, err = s.InitUpload(ctx, userID, input)
	}
	if err != nil {
		return appaction.Result{}, err
	}
	if u.Status == asset_domain.UploadStatusUploading {
		for number := 1; number <= u.PartCount; number++ {
			start := int64(number-1) * u.PartSize
			part := data[start:min(start+u.PartSize, int64(len(data)))]
			digest := sha256.Sum256(part)
			if err := s.PutPart(ctx, userID, u.ID, number, hex.EncodeToString(digest[:]), int64(len(part)), bytes.NewReader(part)); err != nil {
				return appaction.Result{}, err
			}
		}
		u, err = s.CompleteUpload(ctx, userID, u.ID)
		if err != nil {
			return appaction.Result{}, err
		}
	}
	// 校验由现有 Worker 负责。长任务留在资产传输队列，避免占满整轮对话。
	timeout := time.NewTimer(15 * time.Second)
	defer timeout.Stop()
	tick := time.NewTicker(250 * time.Millisecond)
	defer tick.Stop()
	for u.Status == asset_domain.UploadStatusCompleting || u.Status == asset_domain.UploadStatusVerifying {
		select {
		case <-ctx.Done():
			return appaction.Result{}, ctx.Err()
		case <-timeout.C:
			pending := map[string]string{"status": u.Status, "uploadId": asset_domain.FormatID(u.ID)}
			return appaction.Result{Data: pending, Receipt: pending}, nil
		case <-tick.C:
			u, err = s.Upload(ctx, userID, u.ID)
			if err != nil {
				return appaction.Result{}, err
			}
		}
	}
	if u.Status != asset_domain.UploadStatusCompleted || u.Entry == nil {
		return appaction.Result{}, errors.New("asset upload did not publish an entry")
	}
	id := asset_domain.FormatID(u.Entry.ID)
	// Both publication paths require a verified blob. Keep file metadata in the live result only.
	result := map[string]any{
		"status": u.Status, "verified": true, "id": id, "name": u.Entry.Name,
		"originalName": file.Name, "renamed": u.Entry.Name != file.Name,
		"size": u.Entry.Size, "contentType": u.Entry.ContentType,
		"target": strings.Join(path, " / "), "storage": path[0], "directory": "/" + strings.Join(path[1:], "/"),
	}
	// Either initialization or final publication can resolve a concurrent name collision.
	if u.Entry.Name != file.Name {
		result["renameReason"] = uploadNameConflict
	}
	return appaction.Result{Data: result, Receipt: map[string]string{"status": u.Status, "id": id}}, nil
}

// createFolder 由资产服务校验名称、父目录及同名冲突。
func (s *Service) createFolder(ctx context.Context, a appaction.Actor, q folderInput) (appaction.Result, error) {
	entry, err := s.SaveEntry(ctx, a.UserID, 0, asset_req.SaveEntryRequest{ConnectionID: q.ConnectionID, ParentID: q.ParentID, Name: &q.Name})
	if err != nil {
		return appaction.Result{}, err
	}
	return appaction.Result{Data: map[string]any{"id": asset_domain.FormatID(entry.ID), "name": entry.Name, "version": entry.Version}, Receipt: map[string]string{"id": asset_domain.FormatID(entry.ID)}}, nil
}

// changeEntry 仅更新请求的名称或收藏状态。
func (s *Service) changeEntry(ctx context.Context, a appaction.Actor, q entryChange) (appaction.Result, error) {
	id, err := asset_domain.ParseID(q.ID)
	if err != nil || q.Name == nil && q.Starred == nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	entry, err := s.SaveEntry(ctx, a.UserID, id, asset_req.SaveEntryRequest{Version: q.Version, Name: q.Name, Starred: q.Starred})
	if err != nil {
		return appaction.Result{}, err
	}
	return appaction.Result{Data: map[string]any{"id": q.ID, "version": entry.Version, "name": entry.Name, "starred": entry.Starred}, Receipt: map[string]string{"id": q.ID}}, nil
}

const (
	assetTrash   = "trash"
	assetRestore = "restore"
	assetPurge   = "delete"
	assetMove    = "move"
	assetCopy    = "copy"
	assetStar    = "star"
	batchLimit   = 200
)

type selectionQuery struct {
	assetQuery
	Suffix   string `json:"suffix,omitempty" help:"Case-insensitive filename ending such as .jpg."`
	Size     int64  `json:"size,omitempty" help:"Exact byte size."`
	Kind     string `json:"kind,omitempty" options:"file,folder" help:"Defaults to file."`
	RootOnly bool   `json:"rootOnly,omitempty"`
}

// selectEntries freezes a single page of exact id/version pairs before any mutation or approval.
func (s *Service) selectEntries(ctx context.Context, a appaction.Actor, q selectionQuery) (appaction.Result, error) {
	page, err := s.Query(ctx, a.UserID, asset_req.EntryPageRequest{ConnectionID: q.ConnectionID, ParentID: q.ParentID, Search: q.Search, Trash: q.Trash, ViewID: q.ViewID, Sort: q.Sort, FilterQuery: json.RawMessage(q.Filter), Page: max(1, q.Page) - 1, PageSize: batchLimit})
	if err != nil {
		return appaction.Result{}, err
	}
	if q.Kind == "" {
		q.Kind = "file"
	}
	selection := appaction.Selection{}
	for _, e := range page.Entries {
		if e.Kind != q.Kind || q.RootOnly && e.ParentID != nil || q.Size > 0 && q.Size != e.Size || !strings.HasSuffix(strings.ToLower(e.Name), strings.ToLower(q.Suffix)) {
			continue
		}
		id := asset_domain.FormatID(e.ID)
		selection.Items = append(selection.Items, appaction.Versioned{ID: id, Version: e.Version})
		selection.Names = append(selection.Names, e.Name+" ("+id+")")
	}
	count := len(selection.Items)
	data := map[string]any{"count": count, "scanned": len(page.Entries), "totalBeforeSuffixAndSize": page.Total, "hasMore": int64(max(q.Page, 1)*batchLimit) < page.Total, "sample": selection.Names[:min(5, count)]}
	if count > 0 {
		key := rand.Text()
		a.Selections[key] = selection
		data["selectionId"] = key
	}
	return appaction.Result{Data: data, Receipt: map[string]int{"count": count}}, nil
}

type batchInput struct {
	ID           string                `json:"id,omitempty" preview:"true" help:"One entry. Also provide version."`
	Version      int                   `json:"version,omitempty" preview:"true"`
	Items        []appaction.Versioned `json:"items,omitempty" preview:"true" help:"One to 200 entries in one store, instead of id or selectionId."`
	SelectionID  string                `json:"selectionId,omitempty" preview:"true" help:"From asset.select in this run."`
	ConnectionID string                `json:"connectionId,omitempty" preview:"true"`
	ParentID     *string               `json:"parentId,omitempty" preview:"true"`
	Starred      *bool                 `json:"starred,omitempty" preview:"true"`
}

// batchAction binds each action to the same transactional service, never to a model-supplied verb.
func (s *Service) batchAction(verb, mode, title, description string) appaction.Action {
	effect := appaction.Write
	if verb == assetTrash || verb == assetPurge {
		effect = appaction.Destructive
	}
	return appaction.Define(mode, title, description, effect, func(ctx context.Context, a appaction.Actor, q batchInput) (appaction.Result, error) {
		items := q.Items
		if q.SelectionID != "" {
			if items != nil {
				return appaction.Result{}, appaction.ErrArguments
			}
			items = a.Selections[q.SelectionID].Items
		}
		if q.ID != "" || q.Version != 0 {
			if items != nil || q.ID == "" || q.Version < 1 {
				return appaction.Result{}, appaction.ErrArguments
			}
			items = []appaction.Versioned{{ID: q.ID, Version: q.Version}}
		}
		if (verb == assetStar) != (q.Starred != nil) || (verb != assetCopy && verb != assetMove && (q.ParentID != nil || q.ConnectionID != "")) {
			return appaction.Result{}, appaction.ErrArguments
		}
		input := asset_req.BatchRequest{Action: verb, RequestKey: a.RequestID, ConnectionID: q.ConnectionID, ParentID: q.ParentID}
		for _, item := range items {
			input.Entries = append(input.Entries, asset_req.BatchItemRequest{ID: item.ID, Version: item.Version})
		}
		if q.Starred != nil {
			input.Starred = *q.Starred
		}
		op, err := s.Batch(ctx, a.UserID, input)
		if errors.Is(err, asset_domain.ErrConflict) {
			return appaction.Result{}, appaction.ErrConflict
		}
		if errors.Is(err, asset_domain.ErrInvalid) {
			return appaction.Result{}, appaction.ErrArguments
		}
		if err != nil {
			return appaction.Result{}, err
		}
		data := map[string]any{"operationId": asset_domain.FormatID(op.ID), "action": op.Kind, "status": op.Status, "selected": len(items)}
		return appaction.Result{Data: data, Receipt: data}, nil
	})
}

// entryInfo projects user-facing metadata without backend object keys.
func (s *Service) entryInfo(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	e, err := s.Entry(ctx, a.UserID, q.ID)
	if err != nil {
		return appaction.Result{}, err
	}
	return appaction.Result{Data: entryMetadata(e), Receipt: map[string]string{"id": q.ID}}, nil
}

// entryMetadata keeps every ID a string and omits false, empty and folder-irrelevant fields to save model context.
func entryMetadata(e repository.AssetEntry) map[string]any {
	data := map[string]any{"id": asset_domain.FormatID(e.ID), "connectionId": asset_domain.FormatID(e.ConnectionID), "kind": e.Kind, "version": e.Version, "name": e.Name, "updatedAt": e.UpdatedAt.Format(time.RFC3339)}
	if e.Kind == "file" {
		data["size"], data["type"] = e.Size, e.ContentType
	}
	if e.ParentID != nil {
		data["parentId"] = asset_domain.FormatID(*e.ParentID)
	}
	if e.Starred {
		data["starred"] = true
	}
	if e.Locked || e.InheritedLocked {
		data["locked"] = true
	}
	if e.TrashedAt != nil {
		data["trashedAt"] = e.TrashedAt.Format(time.RFC3339)
	}
	return data
}

// folders returns the directory tree as navigable metadata.
func (s *Service) folders(ctx context.Context, a appaction.Actor, _ struct{}) (appaction.Result, error) {
	folders, err := s.Directories(ctx, a.UserID)
	if err != nil {
		return appaction.Result{}, err
	}
	rows := make([]map[string]any, 0, len(folders))
	for _, folder := range folders {
		rows = append(rows, entryMetadata(folder))
	}
	return appaction.Result{Data: rows, Receipt: map[string]int{"count": len(rows)}}, nil
}

// downloadEntry offers only an authenticated application endpoint, never a storage URL.
func (s *Service) downloadEntry(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	e, err := s.Entry(ctx, a.UserID, q.ID)
	if err != nil {
		return appaction.Result{}, err
	}
	if e.Kind != "file" || e.TrashedAt != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	return appaction.Open("/api/assets/entries/"+asset_domain.FormatID(e.ID)+"/content?download=1", e.Name), nil
}

// previewEntry delegates file rendering and unlock requirements to the native viewer.
func (s *Service) previewEntry(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	e, err := s.Entry(ctx, a.UserID, q.ID)
	if err != nil {
		return appaction.Result{}, err
	}
	if e.Kind != "file" || e.TrashedAt != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	return appaction.Open("/assets?file="+asset_domain.FormatID(e.ID), e.Name), nil
}

// saveAgentView passes the selected rule through the existing view validator.
func (s *Service) saveAgentView(ctx context.Context, a appaction.Actor, q appaction.View) (appaction.Result, error) {
	var id int64
	if q.ID != "" {
		parsed, err := asset_domain.ParseID(q.ID)
		if err != nil {
			return appaction.Result{}, appaction.ErrArguments
		}
		id = parsed
	}
	view, err := s.SaveView(ctx, a.UserID, id, asset_req.SaveViewRequest{Version: q.Version, Name: q.Name, Icon: q.Icon, Sort: q.Sort, FilterQuery: json.RawMessage(q.Filter)})
	return appaction.Changed(asset_domain.FormatID(view.ID), err)
}

type viewTargets struct {
	Items []asset_req.BatchItemRequest `json:"items" preview:"true"`
}

// removeViews applies version and last-view checks in the owning service.
func (s *Service) removeViews(ctx context.Context, a appaction.Actor, q viewTargets) (appaction.Result, error) {
	return appaction.Affected(len(q.Items), s.DeleteViews(ctx, a.UserID, q.Items))
}

type transferQuery struct {
	ID string `json:"id,omitempty"`
}

// transfers omits multipart keys and provider errors from upload status.
func (s *Service) transfers(ctx context.Context, a appaction.Actor, q transferQuery) (appaction.Result, error) {
	var list []repository.AssetUpload
	if q.ID != "" {
		id, err := asset_domain.ParseID(q.ID)
		if err != nil {
			return appaction.Result{}, appaction.ErrArguments
		}
		u, err := s.Upload(ctx, a.UserID, id)
		if err != nil {
			return appaction.Result{}, err
		}
		list = []repository.AssetUpload{u}
	} else {
		rows, err := s.Uploads(ctx, a.UserID)
		if err != nil {
			return appaction.Result{}, err
		}
		list = rows
	}
	result := make([]map[string]any, 0, len(list))
	for _, u := range list {
		result = append(result, map[string]any{"id": asset_domain.FormatID(u.ID), "name": u.FileName, "version": u.Version, "size": u.SizeBytes, "status": u.Status, "parts": u.PartCount})
	}
	return appaction.Result{Data: result, Receipt: map[string]int{"count": len(result)}}, nil
}

type transferControl struct {
	appaction.Versioned
	Action string `json:"action" options:"pause,resume,cancel" preview:"true"`
}

// controlTransfer translates user actions into the queue's existing state transitions.
func (s *Service) controlTransfer(ctx context.Context, a appaction.Actor, q transferControl) (appaction.Result, error) {
	id, err := asset_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	statuses := map[string]string{"pause": "paused", "resume": asset_domain.UploadStatusUploading, "cancel": "cleaning"}
	u, err := s.ControlUpload(ctx, a.UserID, id, statuses[q.Action], q.Version)
	if err != nil {
		return appaction.Result{}, err
	}
	data := map[string]any{"id": q.ID, "status": u.Status, "version": u.Version}
	return appaction.Result{Data: data, Receipt: data}, nil
}

// operationStatus reports ongoing cleanup separately from an already removed entry.
func (s *Service) operationStatus(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := asset_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	op, err := s.Operation(ctx, a.UserID, id)
	if err != nil {
		return appaction.Result{}, err
	}
	data := map[string]string{"id": q.ID, "action": op.Kind, "status": op.Status}
	return appaction.Result{Data: data, Receipt: data}, nil
}

// makeThumbnail starts the same rendition job as the asset viewer.
func (s *Service) makeThumbnail(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := asset_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	info, err := s.Thumbnail(ctx, a.UserID, id)
	return appaction.Result{Data: info, Receipt: map[string]string{"id": q.ID}}, err
}

type lockTarget struct {
	appaction.Versioned
	Kind   string `json:"kind" options:"entry,storage" preview:"true"`
	Locked bool   `json:"locked" preview:"true"`
}

// setAssetLock delegates unlock-lease verification to the original lock service.
func (s *Service) setAssetLock(ctx context.Context, a appaction.Actor, q lockTarget) (appaction.Result, error) {
	id, err := asset_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	input := asset_req.LockRequest{Version: q.Version, Locked: q.Locked}
	if q.Kind == "storage" {
		_, err = s.LockConnection(ctx, a.UserID, id, a.SessionKey, input)
	} else {
		_, err = s.LockEntry(ctx, a.UserID, id, a.SessionKey, input)
	}
	return appaction.Changed(q.ID, err)
}

// checkStorage excludes connection details and raw network failures.
func (s *Service) checkStorage(ctx context.Context, a appaction.Actor, q appaction.Target) (appaction.Result, error) {
	id, err := asset_domain.ParseID(q.ID)
	if err != nil {
		return appaction.Result{}, appaction.ErrArguments
	}
	_, err = s.TestConnection(ctx, a.UserID, id)
	return appaction.Changed(q.ID, err)
}

type metadataFile struct {
	Attachment int `json:"attachment" preview:"true"`
}

// importFile only accepts metadata from a file attached to this message.
func (s *Service) importFile(ctx context.Context, a appaction.Actor, q metadataFile) (appaction.Result, error) {
	var data asset_req.ImportMetadataRequest
	if err := appaction.DecodeAttachment(ctx, a, q.Attachment, &data); err != nil {
		return appaction.Result{}, err
	}
	return appaction.Affected(len(data.Entries), s.ImportMetadata(ctx, a.UserID, data.Entries))
}
