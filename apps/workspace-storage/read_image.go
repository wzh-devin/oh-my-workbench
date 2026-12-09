package main

import (
	"bytes"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"io/fs"
	"net/http"

	"github.com/gin-gonic/gin"
)

// handleReadImage returns one size-checked workspace image, with its format determined from the bytes.
func (s *storageServer) handleReadImage(c *gin.Context) {
	path := c.Query("path")
	if !fs.ValidPath(path) || len(path) > 1024 {
		respondStorageFailure(c, http.StatusBadRequest, "需要规范的工作区相对路径")
		return
	}
	f, info, err := openReadPath(c.GetString(ctxWorkspaceDirKey), path)
	if err != nil {
		abortStorageError(c, err)
		return
	}
	defer f.Close()
	if !info.Mode().IsRegular() {
		abortStorageError(c, ErrNotRegularFile)
		return
	}
	const maxImageBytes = 4 << 20
	if info.Size() > maxImageBytes {
		abortStorageError(c, ErrFileTooLarge)
		return
	}
	data, err := io.ReadAll(io.LimitReader(f, maxImageBytes+1))
	if err != nil {
		abortStorageError(c, err)
		return
	}
	if len(data) > maxImageBytes {
		abortStorageError(c, ErrFileTooLarge)
		return
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "png" && format != "jpeg") || config.Width <= 0 || config.Height <= 0 || config.Width > 16000000/config.Height {
		respondStorageFailure(c, http.StatusUnsupportedMediaType, "需要有效的 PNG/JPEG 图片，最多 1600 万像素")
		return
	}
	respondStorageSuccess(c, gin.H{"path": path, "version": fileVersion(info), "width": config.Width, "height": config.Height, "mimeType": "image/" + format, "data": data})
}
