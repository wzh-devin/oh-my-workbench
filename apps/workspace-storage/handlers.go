package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"

	"github.com/gin-gonic/gin"
)

const ctxWorkspaceDirKey = "wsDir"
const (
	storageSuccessMessage = "success"
	maxDeletePaths        = 20
	maxDeleteBodyBytes    = 128 << 10
)

type storageServer struct {
	rootDir    string
	homeDir    string
	token      string
	mutationMu sync.Mutex
}

type storageResponse struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data"`
}

type writeFileRequest struct {
	Path    string  `json:"path" binding:"required"`
	Content *string `json:"content" binding:"required"`
}

type deleteRequest struct {
	Paths     []string `json:"paths"`
	Recursive bool     `json:"recursive"`
}

type deleteResult struct {
	Path    string `json:"path"`
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type deleteResponse struct {
	Results []deleteResult `json:"results"`
}

// respondStorageSuccess 统一所有 JSON 成功响应，原始文件下载保持二进制流。
func respondStorageSuccess(c *gin.Context, data any) {
	c.JSON(http.StatusOK, storageResponse{
		Code:    0,
		Message: storageSuccessMessage,
		Data:    data,
	})
}

// respondStorageFailure 使用 HTTP 状态码作为业务错误码，并终止后续处理。
func respondStorageFailure(c *gin.Context, status int, message string) {
	c.AbortWithStatusJSON(status, storageResponse{
		Code:    status,
		Message: message,
		Data:    nil,
	})
}

// requireAuth 校验 Authorization: Bearer <STORAGE_TOKEN>（常量时间比较）。
func (s *storageServer) requireAuth() gin.HandlerFunc {
	return func(c *gin.Context) {
		authHeader := c.GetHeader("Authorization")
		const prefix = "Bearer "
		if !strings.HasPrefix(authHeader, prefix) ||
			subtle.ConstantTimeCompare([]byte(authHeader[len(prefix):]), []byte(s.token)) != 1 {
			respondStorageFailure(c, http.StatusUnauthorized, "invalid or missing bearer token")
			return
		}
		c.Next()
	}
}

// resolveWorkspace 统一校验 :rootKey 并注入工作区物理目录到上下文，避免各 handler 重复校验。
func (s *storageServer) resolveWorkspace() gin.HandlerFunc {
	return func(c *gin.Context) {
		rootKey := c.Param("rootKey")
		if err := ValidateRootKey(rootKey); err != nil {
			respondStorageFailure(c, http.StatusBadRequest, err.Error())
			return
		}
		c.Set(ctxWorkspaceDirKey, filepath.Join(s.rootDir, rootKey))
		c.Next()
	}
}

func (s *storageServer) handleHealthz(c *gin.Context) {
	respondStorageSuccess(c, gin.H{"status": "ok"})
}

func (s *storageServer) handleInitWorkspace(c *gin.Context) {
	s.mutationMu.Lock()
	defer s.mutationMu.Unlock()
	if err := os.MkdirAll(c.GetString(ctxWorkspaceDirKey), 0o750); err != nil {
		abortStorageError(c, err)
		return
	}
	// The sandbox binds this directory, so it must exist before any lease. Docker would otherwise create it as root.
	if err := os.MkdirAll(jobsDir(s.homeDir, c.Param("rootKey")), 0o750); err != nil {
		abortStorageError(c, err)
		return
	}
	respondStorageSuccess(c, gin.H{"ok": true})
}

func (s *storageServer) handleDeleteWorkspace(c *gin.Context) {
	s.mutationMu.Lock()
	defer s.mutationMu.Unlock()
	if err := os.RemoveAll(c.GetString(ctxWorkspaceDirKey)); err != nil {
		abortStorageError(c, err)
		return
	}
	if err := os.RemoveAll(jobsDir(s.homeDir, c.Param("rootKey"))); err != nil {
		abortStorageError(c, err)
		return
	}
	respondStorageSuccess(c, gin.H{"ok": true})
}

// handleDelete 删除文件
func (s *storageServer) handleDelete(c *gin.Context) {
	body, err := io.ReadAll(http.MaxBytesReader(
		c.Writer,
		c.Request.Body,
		maxDeleteBodyBytes,
	))
	if err != nil {
		status, message := http.StatusBadRequest, "读取删除请求失败"
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			status, message = http.StatusRequestEntityTooLarge, "删除请求体不能超过 128 KiB"
		}
		respondStorageFailure(c, status, message)
		return
	}

	var request deleteRequest
	if err := json.Unmarshal(body, &request); err != nil {
		respondStorageFailure(
			c,
			http.StatusBadRequest,
			"请求体必须是合法 JSON，paths 为字符串数组，recursive 为布尔值",
		)
		return
	}

	if len(request.Paths) == 0 || len(request.Paths) > maxDeletePaths {
		respondStorageFailure(c, http.StatusBadRequest, "paths 必须包含 1–20 条相对路径")
		return
	}

	for index, path := range request.Paths {
		if path == "." ||
			!filepath.IsLocal(path) ||
			filepath.Clean(path) != path ||
			strings.ContainsAny(path, "\\\x00") {
			respondStorageFailure(
				c,
				http.StatusBadRequest,
				"paths 必须使用规范相对路径，不能包含工作区根目录或路径穿越",
			)
			return
		}

		for _, prior := range request.Paths[:index] {
			if prior == path ||
				strings.HasPrefix(prior, path+"/") ||
				strings.HasPrefix(path, prior+"/") {
				respondStorageFailure(
					c,
					http.StatusBadRequest,
					"paths 不能包含重复路径或互相嵌套的路径",
				)
				return
			}
		}
	}

	s.mutationMu.Lock()
	defer s.mutationMu.Unlock()
	failures, err := DeleteFiles(
		c.Request.Context(),
		c.GetString(ctxWorkspaceDirKey),
		request.Paths,
		request.Recursive,
	)
	if err != nil {
		code, message := storageErrorResponse(err)
		respondStorageFailure(c, code, message)
		return
	}

	results := make([]deleteResult, len(request.Paths))
	for index, path := range request.Paths {
		code, message := storageErrorResponse(failures[index])
		results[index] = deleteResult{
			Path:    path,
			Code:    code,
			Message: message,
		}
	}

	respondStorageSuccess(c, deleteResponse{Results: results})
}

func (s *storageServer) handleListTree(c *gin.Context) {
	entries, err := ListTree(c.GetString(ctxWorkspaceDirKey), c.Query("path"))
	if err != nil {
		abortStorageError(c, err)
		return
	}
	respondStorageSuccess(c, gin.H{"items": entries})
}

func (s *storageServer) handleReadFile(c *gin.Context) {
	content, err := ReadFileSafe(c.GetString(ctxWorkspaceDirKey), c.Query("path"))
	if err != nil {
		abortStorageError(c, err)
		return
	}
	respondStorageSuccess(c, gin.H{"content": content})
}

// handleReadFileRaw serves original bytes, optionally bound to a previously inspected document version.
func (s *storageServer) handleReadFileRaw(c *gin.Context) {
	data, err := readFileLimited(c.GetString(ctxWorkspaceDirKey), c.Query("path"), MaxRawReadBytes, c.Query("version"))
	if err != nil {
		abortStorageError(c, err)
		return
	}
	contentType := http.DetectContentType(data)
	c.Data(http.StatusOK, contentType, data)
}

func (s *storageServer) handleWriteFile(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, MaxWriteBytes+64*1024)
	var req writeFileRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			abortStorageError(c, err)
		} else {
			respondStorageFailure(c, http.StatusBadRequest, "path、content 必填，content 可以是空字符串")
		}
		return
	}
	s.mutationMu.Lock()
	defer s.mutationMu.Unlock()
	if err := WriteFileAtomic(c.GetString(ctxWorkspaceDirKey), req.Path, *req.Content); err != nil {
		abortStorageError(c, err)
		return
	}
	respondStorageSuccess(c, gin.H{"ok": true})
}

// handleWriteFileRaw 将上传流直接写入临时文件，不再将整个二进制文件放入内存。
func (server *storageServer) handleWriteFileRaw(ctx *gin.Context) {
	path := ctx.Query("path")
	if path == "" {
		respondStorageFailure(ctx, http.StatusBadRequest, "path is required")
		return
	}
	server.mutationMu.Lock()
	defer server.mutationMu.Unlock()
	size, err := writeFileAtomic(ctx.GetString(ctxWorkspaceDirKey), path, ctx.Request.Body, MaxRawWriteBytes, publishOptions{})
	if err != nil {
		abortStorageError(ctx, err)
		return
	}
	respondStorageSuccess(ctx, gin.H{"ok": true, "size": size})
}

// handleListFilesPage 校验分页参数，只有首次查询可省略目录版本。
func (server *storageServer) handleListFilesPage(ctx *gin.Context) {
	var query struct {
		Path    string `form:"path"`
		Offset  int    `form:"offset" binding:"gte=0"`
		Limit   int    `form:"limit" binding:"gte=0,lte=200"`
		Version string `form:"version"`
	}
	if err := ctx.ShouldBindQuery(&query); err != nil || (query.Offset > 0 && query.Version == "") {
		respondStorageFailure(ctx, http.StatusBadRequest, "分页参数无效；续页必须携带 version")
		return
	}
	if query.Limit == 0 {
		query.Limit = DefaultPageEntries
	}
	if query.Path == "/" || query.Path == "./" {
		query.Path = ""
	}
	page, err := ListFilesPage(ctx.Request.Context(), ctx.GetString(ctxWorkspaceDirKey), query.Path, query.Offset, query.Limit, query.Version)
	if err != nil {
		abortStorageError(ctx, err)
		return
	}
	respondStorageSuccess(ctx, page)
}

// handleReadFilePage 按字节分页，版本与下一偏移由服务端返回。
func (server *storageServer) handleReadFilePage(ctx *gin.Context) {
	var query struct {
		Path    string `form:"path" binding:"required"`
		Offset  int64  `form:"offset" binding:"gte=0"`
		Limit   int    `form:"limit" binding:"gte=0,lte=32768"`
		Version string `form:"version"`
	}
	if err := ctx.ShouldBindQuery(&query); err != nil || (query.Offset > 0 && query.Version == "") || (query.Limit > 0 && query.Limit < 256) {
		respondStorageFailure(ctx, http.StatusBadRequest, "读取参数无效；limit 为 256–32768 字节，续读必须携带 version")
		return
	}
	if query.Limit == 0 {
		query.Limit = DefaultPageBytes
	}
	page, err := ReadFilePage(ctx.GetString(ctxWorkspaceDirKey), query.Path, query.Offset, query.Limit, query.Version)
	if err != nil {
		abortStorageError(ctx, err)
		return
	}
	respondStorageSuccess(ctx, page)
}

// handleEditFile 复用写入互斥，避免同一存储服务内的版本检查与提交互相穿插。
func (server *storageServer) handleEditFile(ctx *gin.Context) {
	var request struct {
		Path    string  `json:"path" binding:"required"`
		OldText string  `json:"oldText" binding:"required"`
		NewText *string `json:"newText" binding:"required"`
		Version string  `json:"version" binding:"required"`
	}
	ctx.Request.Body = http.MaxBytesReader(ctx.Writer, ctx.Request.Body, 2*MaxWriteBytes+64*1024)
	if err := ctx.ShouldBindJSON(&request); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			abortStorageError(ctx, err)
		} else {
			respondStorageFailure(ctx, http.StatusBadRequest, "path、oldText、newText、version 必填，newText 可以是空字符串")
		}
		return
	}
	server.mutationMu.Lock()
	defer server.mutationMu.Unlock()
	version, err := EditFile(ctx.GetString(ctxWorkspaceDirKey), request.Path, request.OldText, *request.NewText, request.Version)
	if err != nil {
		abortStorageError(ctx, err)
		return
	}
	respondStorageSuccess(ctx, gin.H{"path": request.Path, "version": version})
}

// abortStorageError 所有文件接口复用同一错误映射。
func abortStorageError(ctx *gin.Context, err error) {
	code, message := storageErrorResponse(err)
	respondStorageFailure(ctx, code, message)
}

// storageErrorResponse 为单项与批量结果统一数字码和安全消息，不暴露宿主机路径。
func storageErrorResponse(err error) (int, string) {
	var tooLarge *http.MaxBytesError
	switch {
	case err == nil:
		return 0, storageSuccessMessage
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return http.StatusRequestTimeout, "操作已取消或超时，请核对文件状态"
	case errors.Is(err, ErrPathEscape), errors.Is(err, os.ErrPermission):
		return http.StatusForbidden, "路径不安全或没有访问权限"
	case errors.Is(err, os.ErrNotExist):
		return http.StatusNotFound, "路径不存在"
	case errors.Is(err, ErrFileTooLarge), errors.As(err, &tooLarge):
		return http.StatusRequestEntityTooLarge, "文件或请求超过大小限制"
	case errors.Is(err, ErrNotRegularFile):
		return http.StatusUnsupportedMediaType, "路径类型不符合要求"
	case errors.Is(err, ErrBinaryFile):
		return http.StatusUnprocessableEntity, "二进制内容不能作为 UTF-8 文本读取或编辑"
	case errors.Is(err, ErrFileChanged):
		return http.StatusConflict, "文件或目录已变化，请重新读取，不要复用旧版本"
	case errors.Is(err, ErrEditConflict):
		return http.StatusConflict, "oldText 必须在文件中精确匹配一次，未执行修改"
	case errors.Is(err, ErrInvalidRange):
		return http.StatusRequestedRangeNotSatisfiable, "偏移超出范围或不在 UTF-8 字符边界"
	case errors.Is(err, ErrInvalidCursor):
		return http.StatusRequestedRangeNotSatisfiable, "游标无效或续页参数已改变。请原样使用 pagination.next 的全部参数续页，或移除 cursor 重新读取。"
	case errors.Is(err, os.ErrExist):
		return http.StatusConflict, "目标已存在"
	case errors.Is(err, syscall.ENOTEMPTY):
		return http.StatusConflict, "目录非空，未删除该目录"
	case errors.Is(err, syscall.ENOTDIR), errors.Is(err, os.ErrInvalid):
		return http.StatusBadRequest, "路径类型或格式不正确"
	default:
		slog.Error("workspace storage operation failed", "error", err)
		return http.StatusInternalServerError, "存储操作失败，修改可能已部分发生，请核对状态后处理"
	}
}
