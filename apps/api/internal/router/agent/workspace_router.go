package agent

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	workbench_storage "github.com/devin/oh-my-workbench/api/internal/platform/workbench-storage"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	workspace_service "github.com/devin/oh-my-workbench/api/internal/service/workspace"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"
	"gorm.io/gorm"
)

// WorkspaceRouter 暴露工作区元数据管理与安全文件浏览/读写 HTTP 接口。
type WorkspaceRouter struct {
	service *workspace_service.Service
}

func NewWorkspaceRouter(service *workspace_service.Service) *WorkspaceRouter {
	return &WorkspaceRouter{service: service}
}

// RegisterRoutes 在已通过 RequireSession 鉴权的 /api/agent 路由组下注册工作区路由。
func (h *WorkspaceRouter) RegisterRoutes(group *gin.RouterGroup) {
	h.registerSandboxes(group.Group("/sandboxes"))
	group.GET("/workspaces", h.listWorkspaces)
	group.POST("/workspaces", h.createWorkspace)
	group.GET("/workspaces/:id", h.getWorkspace)
	group.PATCH("/workspaces/:id", h.renameWorkspace)
	group.POST("/workspaces/:id/archive", h.archiveWorkspace)
	group.POST("/workspaces/:id/restore", h.restoreWorkspace)
	group.POST("/workspaces/:id/default", h.setDefaultWorkspace)
	group.DELETE("/workspaces/:id", h.deleteWorkspace)
	group.GET("/workspaces/:id/tree", h.listTree)
	group.GET("/workspaces/:id/file", h.readFile)
	group.GET("/workspaces/:id/file/raw", h.readFileRaw)
	group.PUT("/workspaces/:id/file", h.writeFile)
	group.POST("/workspaces/:id/upload", h.uploadFile)
	group.GET("/workspaces/:id/environment", h.environment)
	group.PUT("/workspaces/:id/environment", logging.SensitiveBody, h.saveEnvironment)
	group.GET("/workspaces/:id/services", h.workspaceServices)
	group.GET("/workspaces/:id/services/:serviceId", h.workspaceServices)
	group.POST("/workspaces/:id/services/:serviceId/:action", h.workspaceServices)
}

type workspaceItem struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	Kind       string  `json:"kind"`
	RootKey    string  `json:"rootKey"`
	Status     string  `json:"status"`
	Version    int     `json:"version"`
	IsDefault  bool    `json:"isDefault"`
	ArchivedAt *string `json:"archivedAt,omitempty"`
	CreatedAt  string  `json:"createdAt"`
	UpdatedAt  string  `json:"updatedAt"`
}

type createWorkspaceBody struct {
	Name string `json:"name" binding:"required,max=100"`
}

type renameWorkspaceBody struct {
	Name    string `json:"name" binding:"required,max=100"`
	Version int    `json:"version" binding:"required,min=1"`
}

type workspaceVersionBody struct {
	Version int `json:"version" binding:"required,min=1"`
}

type writeWorkspaceFileBody struct {
	Path    string `json:"path" binding:"required"`
	Content string `json:"content"`
}

// toWorkspaceItem serializes workspace metadata for the sidebar and archive.
func toWorkspaceItem(r repository.AgentWorkspace) workspaceItem {
	var archivedAt *string
	if r.ArchivedAt != nil {
		formatted := r.ArchivedAt.UTC().Format(time.RFC3339)
		archivedAt = &formatted
	}
	return workspaceItem{
		ID:         strconv.FormatInt(r.ID, 10),
		Name:       r.Name,
		Kind:       r.Kind,
		RootKey:    r.RootKey,
		Status:     r.Status,
		Version:    r.Version,
		IsDefault:  r.IsDefault,
		ArchivedAt: archivedAt,
		CreatedAt:  r.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt:  r.UpdatedAt.UTC().Format(time.RFC3339),
	}
}

// setDefaultWorkspace changes the default selected when creating a conversation.
func (h *WorkspaceRouter) setDefaultWorkspace(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	var body workspaceVersionBody
	if !ok || !readWorkspaceJSON(c, &body, 64<<10) {
		return
	}
	if err := h.service.SetDefault(c.Request.Context(), id, body.Version); err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, gin.H{"ok": true})
}

func (h *WorkspaceRouter) listWorkspaces(c *gin.Context) {
	archived := c.Query("archived") == "true"
	records, err := h.service.ListByArchived(c.Request.Context(), archived)
	if err != nil {
		failWorkspace(c, err)
		return
	}
	items := make([]workspaceItem, 0, len(records))
	for _, r := range records {
		items = append(items, toWorkspaceItem(r))
	}
	response.Success(c, gin.H{"items": items})
}

func (h *WorkspaceRouter) createWorkspace(c *gin.Context) {
	var body createWorkspaceBody
	if !readWorkspaceJSON(c, &body, 64<<10) {
		return
	}
	record, err := h.service.Create(c.Request.Context(), body.Name)
	if err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, toWorkspaceItem(record))
}

func (h *WorkspaceRouter) getWorkspace(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	record, err := h.service.Get(c.Request.Context(), id)
	if err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, toWorkspaceItem(record))
}

func (h *WorkspaceRouter) renameWorkspace(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	var body renameWorkspaceBody
	if !readWorkspaceJSON(c, &body, 64<<10) {
		return
	}
	record, err := h.service.Rename(c.Request.Context(), id, body.Name, body.Version)
	if err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, toWorkspaceItem(record))
}

func (h *WorkspaceRouter) archiveWorkspace(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	var body workspaceVersionBody
	if !readWorkspaceJSON(c, &body, 64<<10) {
		return
	}
	record, err := h.service.Archive(c.Request.Context(), id, body.Version)
	if err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, toWorkspaceItem(record))
}

func (h *WorkspaceRouter) restoreWorkspace(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	var body workspaceVersionBody
	if !readWorkspaceJSON(c, &body, 64<<10) {
		return
	}
	record, err := h.service.Restore(c.Request.Context(), id, body.Version)
	if err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, toWorkspaceItem(record))
}

func (h *WorkspaceRouter) deleteWorkspace(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	version, err := strconv.Atoi(c.Query("version"))
	if err != nil || version <= 0 {
		response.Fail(c, http.StatusBadRequest, "缺少有效的版本号")
		return
	}
	if err := h.service.Delete(c.Request.Context(), id, version); err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, gin.H{"ok": true})
}

func (h *WorkspaceRouter) listTree(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	items, err := h.service.ListTree(c.Request.Context(), id, c.Query("path"))
	if err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, gin.H{"items": items})
}

func (h *WorkspaceRouter) readFile(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	content, err := h.service.ReadFile(c.Request.Context(), id, c.Query("path"))
	if err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, gin.H{"content": content})
}

func (h *WorkspaceRouter) readFileRaw(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	data, contentType, err := h.service.ReadFileBytes(c.Request.Context(), id, c.Query("path"))
	if err != nil {
		failWorkspace(c, err)
		return
	}
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "private, max-age=300")
	c.Data(http.StatusOK, contentType, data)
}

func (h *WorkspaceRouter) writeFile(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	var body writeWorkspaceFileBody
	// 与 workspace-storage 的 2 MiB 文本上限对齐并预留 JSON 包装开销
	if !readWorkspaceJSON(c, &body, (2<<20)+(64<<10)) {
		return
	}
	if err := h.service.WriteFile(c.Request.Context(), id, body.Path, body.Content); err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, gin.H{"ok": true})
}

const maxWorkspaceUploadBytes int64 = 20 << 20

// sanitizeUploadFilename 清理客户端上传的文件名，剥离路径片段并保留可读扩展名。
func sanitizeUploadFilename(raw string) string {
	cleaned := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	base := filepath.Base(cleaned)
	base = strings.Map(func(r rune) rune {
		if r < 0x20 || r == '/' || r == '\\' || r == 0x7f {
			return -1
		}
		return r
	}, base)
	base = strings.TrimSpace(base)
	if base == "" || base == "." || base == ".." {
		return "upload.bin"
	}
	if len(base) > 160 {
		ext := filepath.Ext(base)
		stem := strings.TrimSuffix(base, ext)
		if len(stem) > 120 {
			stem = stem[:120]
		}
		base = stem + ext
	}
	return base
}

// uploadFile 保存文件并返回摘要，后续转存时可确认仍是本次选择的内容。
func (h *WorkspaceRouter) uploadFile(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxWorkspaceUploadBytes+(1<<20))
	header, err := c.FormFile("file")
	if err != nil {
		response.Fail(c, http.StatusBadRequest, "请选择需要上传的文件")
		return
	}
	if header.Size > maxWorkspaceUploadBytes {
		response.Fail(c, http.StatusRequestEntityTooLarge, "文件大小不能超过 20 MB")
		return
	}
	file, err := header.Open()
	if err != nil {
		response.Fail(c, http.StatusBadRequest, "无法读取上传的文件")
		return
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, maxWorkspaceUploadBytes+1))
	if err != nil {
		response.Fail(c, http.StatusBadRequest, "文件读取失败，请重试")
		return
	}
	if int64(len(data)) > maxWorkspaceUploadBytes {
		response.Fail(c, http.StatusRequestEntityTooLarge, "文件大小不能超过 20 MB")
		return
	}

	safeName := sanitizeUploadFilename(header.Filename)
	relPath := "uploads/" + safeName
	if err := h.service.WriteFileBytes(c.Request.Context(), id, relPath, data); err != nil {
		failWorkspace(c, err)
		return
	}
	mediaType := header.Header.Get("Content-Type")
	if mediaType == "" || mediaType == "application/octet-stream" {
		mediaType = http.DetectContentType(data)
	}
	digest := sha256.Sum256(data)
	response.Success(c, gin.H{
		"sha256":    hex.EncodeToString(digest[:]),
		"path":      relPath,
		"name":      safeName,
		"size":      len(data),
		"mediaType": mediaType,
	})
}

func parseWorkspaceID(c *gin.Context, raw string) (int64, bool) {
	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || id <= 0 || strconv.FormatInt(id, 10) != raw {
		response.Fail(c, http.StatusBadRequest, "无效的工作区 ID")
		return 0, false
	}
	return id, true
}

func readWorkspaceJSON(c *gin.Context, input any, maxBytes int64) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBytes)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(input) != nil || decoder.Decode(new(any)) != io.EOF || binding.Validator.ValidateStruct(input) != nil {
		response.Fail(c, http.StatusBadRequest, "请求参数无效")
		return false
	}
	return true
}

func failWorkspace(c *gin.Context, err error) {
	switch {
	case errors.Is(err, workspace_service.ErrExecutorDisabled), errors.Is(err, workspace_service.ErrStopFailed):
		response.Fail(c, http.StatusServiceUnavailable, err.Error())
	case errors.Is(err, repository.ErrProfileName), errors.Is(err, workspace_service.ErrSandboxConflict):
		response.Fail(c, http.StatusConflict, err.Error())
	case errors.Is(err, protocol.ErrImage), errors.Is(err, workspace_service.ErrProfileInvalid), errors.Is(err, protocol.ErrEnvironment), errors.Is(err, workspace_service.ErrInvalidName),
		errors.Is(err, workbench_storage.ErrInvalidRequest),
		errors.Is(err, workbench_storage.ErrNotRegularFile):
		response.Fail(c, http.StatusBadRequest, err.Error())
	case errors.Is(err, workbench_storage.ErrPathEscape):
		response.Fail(c, http.StatusForbidden, "路径越界，拒绝访问")
	case errors.Is(err, gorm.ErrRecordNotFound),
		errors.Is(err, agent_domain.ErrNotFound),
		errors.Is(err, workspace_service.ErrWorkspaceNotFound),
		errors.Is(err, workbench_storage.ErrNotFound):
		response.Fail(c, http.StatusNotFound, "工作区或文件不存在")
	case errors.Is(err, workspace_service.ErrWorkspaceNotArchived):
		response.Fail(c, http.StatusConflict, "请先归档工作区后再永久删除")
	case errors.Is(err, workspace_service.ErrVersionConflict),
		errors.Is(err, agent_domain.ErrConflict):
		response.Fail(c, http.StatusConflict, "工作区已被修改，请刷新后重试")
	case errors.Is(err, workbench_storage.ErrFileTooLarge):
		response.Fail(c, http.StatusRequestEntityTooLarge, "文件超出最大大小限制")
	case errors.Is(err, workspace_service.ErrStorageNotSet),
		errors.Is(err, workbench_storage.ErrUnavailable),
		errors.Is(err, workbench_storage.ErrUnauthorized):
		logging.Error(c.Request.Context(), "workspace.storage_unavailable", err)
		response.Fail(c, http.StatusServiceUnavailable, "工作区文件服务暂不可用")
	default:
		logging.Error(c.Request.Context(), "workspace.internal_error", err)
		response.Fail(c, http.StatusInternalServerError, "工作区操作失败")
	}
}

// environment returns approved toolchains and saved launch overrides for one active workspace.
func (h *WorkspaceRouter) environment(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	data, err := h.service.Environment(c.Request.Context(), id)
	if err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, data)
}

// saveEnvironment updates the next launch and optionally retires the displayed generation.
func (h *WorkspaceRouter) saveEnvironment(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	var input struct {
		Version     int                   `json:"version" binding:"required,min=1"`
		Environment *protocol.Environment `json:"environment" binding:"required"`
		Stop        string                `json:"stop" binding:"omitempty,len=64,hexadecimal"`
	}
	if !ok || !readWorkspaceJSON(c, &input, 64<<10) {
		return
	}
	if err := h.service.SaveEnvironment(c.Request.Context(), id, input.Version, *input.Environment, input.Stop); err != nil {
		failWorkspace(c, err)
		return
	}
	response.Success(c, gin.H{"ok": true})
}
