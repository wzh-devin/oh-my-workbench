package main

import (
	"crypto/subtle"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
)

const ctxWorkspaceDirKey = "wsDir"

type storageServer struct {
	rootDir string
	token string
}

type writeFileRequest struct {
	Path    string `json:"path"`
	Content string `json:"content"`
}

// requireAuth 校验 Authorization: Bearer <STORAGE_TOKEN>（常量时间比较）。
func (s *storageServer) requireAuth() gin.HandlerFunc {
	return func(c *gin.Context) {
		authHeader := c.GetHeader("Authorization")
		const prefix = "Bearer "
		if !strings.HasPrefix(authHeader, prefix) ||
			subtle.ConstantTimeCompare([]byte(authHeader[len(prefix):]), []byte(s.token)) != 1 {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
					"code":    "UNAUTHORIZED",
					"message": "invalid or missing bearer token",
				})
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
			c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{
				"code": "INVALID_ROOT_KEY",
				"message": err.Error(),
			})
			return
		}
		c.Set(ctxWorkspaceDirKey, filepath.Join(s.rootDir, rootKey))
		c.Next()
	}
}

func (s *storageServer) handleHealthz(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"status": "ok", "root": s.rootDir})
}

func (s *storageServer) handleInitWorkspace(c *gin.Context) {
	if err := os.MkdirAll(c.GetString(ctxWorkspaceDirKey), 0o750); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "INIT_FAILED", "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *storageServer) handleDeleteWorkspace(c *gin.Context) {
	if err := os.RemoveAll(c.GetString(ctxWorkspaceDirKey)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DELETE_FAILED", "message": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *storageServer) handleListTree(c *gin.Context) {
	entries, err := ListTree(c.GetString(ctxWorkspaceDirKey), c.Query("path"))
	if err != nil {
		abortStorageError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"items": entries})
}

func (s *storageServer) handleReadFile(c *gin.Context) {
	content, err := ReadFileSafe(c.GetString(ctxWorkspaceDirKey), c.Query("path"))
	if err != nil {
		abortStorageError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"content": content})
}

func (s *storageServer) handleReadFileRaw(c *gin.Context) {
	data, err := ReadFileBytesSafe(c.GetString(ctxWorkspaceDirKey), c.Query("path"))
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
		c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_BODY", "message": "invalid json or missing path"})
		return
	}
	if strings.TrimSpace(req.Path) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_PATH", "message": "path is required"})
		return
	}
	if err := WriteFileAtomic(c.GetString(ctxWorkspaceDirKey), req.Path, req.Content); err != nil {
		abortStorageError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *storageServer) handleWriteFileRaw(c *gin.Context) {
	relPath := strings.TrimSpace(c.Query("path"))
	if relPath == "" {
		c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_PATH", "message": "path is required"})
		return
	}
	data, err := io.ReadAll(io.LimitReader(c.Request.Body, MaxRawWriteBytes+1))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_BODY", "message": "failed to read upload body"})
		return
	}
	if int64(len(data)) > MaxRawWriteBytes {
		abortStorageError(c, ErrFileTooLarge)
		return
	}
	if err := WriteFileBytesAtomic(c.GetString(ctxWorkspaceDirKey), relPath, data); err != nil {
		abortStorageError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true, "size": len(data)})
}

func abortStorageError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, ErrPathEscape):
		c.JSON(http.StatusForbidden, gin.H{"code": "PATH_ESCAPE", "message": err.Error()})
	case errors.Is(err, os.ErrNotExist):
		c.JSON(http.StatusNotFound, gin.H{"code": "NOT_FOUND", "message": "path not found"})
	case errors.Is(err, ErrFileTooLarge):
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"code": "FILE_TOO_LARGE", "message": err.Error()})
	case errors.Is(err, ErrNotRegularFile):
		c.JSON(http.StatusBadRequest, gin.H{"code": "NOT_REGULAR_FILE", "message": err.Error()})
	case errors.Is(err, ErrBinaryFile):
		c.JSON(http.StatusUnprocessableEntity, gin.H{"code": "BINARY_FILE", "message": "该文件为二进制文件，不能以纯文本读取"})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"code": "STORAGE_ERROR", "message": err.Error()})
	}
}