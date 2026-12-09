package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/gin-gonic/gin"
)

const (
	readDirectory = "directory"
	readText      = "text"
	readDocument  = "document"
)

type pagePosition struct {
	Binding string
	Version string
	Offset  int64
	Line    int
}

// cursor binds a continuation to its workspace, normalized selection and server secret.
func (s *storageServer) cursor(selection any, pos pagePosition) string {
	raw, _ := json.Marshal(selection)
	mac := hmac.New(sha256.New, []byte(s.token))
	mac.Write(raw)
	pos.Binding = base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	data, _ := json.Marshal(pos)
	mac.Reset()
	mac.Write(data)
	return base64.RawURLEncoding.EncodeToString(append(mac.Sum(nil), data...))
}

// position validates the signature before accepting any offset from the caller.
func (s *storageServer) position(token string, selection any) (pagePosition, error) {
	var pos pagePosition
	if token == "" {
		return pos, nil
	}
	data, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil || len(data) <= sha256.Size || len(data) > 1024 {
		return pos, ErrInvalidCursor
	}
	if err = json.Unmarshal(data[sha256.Size:], &pos); err != nil || !hmac.Equal([]byte(s.cursor(selection, pos)), []byte(token)) {
		return pos, ErrInvalidCursor
	}
	return pos, nil
}

type readRequest struct {
	Path      string `json:"path" binding:"max=1024"`
	StartLine int    `json:"startLine,omitempty" binding:"gte=0"`
	MaxLines  int    `json:"maxLines,omitempty" binding:"gte=0,lte=4000"`
	PageBytes int    `json:"pageBytes,omitempty" binding:"gte=0,lte=32768"`
	Limit     int    `json:"limit,omitempty" binding:"gte=0,lte=200"`
	Cursor    string `json:"cursor,omitempty" binding:"max=2048"`
}

// openReadPath returns a confined, nonblocking handle and metadata for that same entry.
func openReadPath(ws, path string) (*os.File, os.FileInfo, error) {
	root, err := openWorkspaceRoot(ws)
	if err != nil {
		return nil, nil, err
	}
	defer root.Close()
	if _, err := ResolveSafePath(root.Name(), path); err != nil {
		return nil, nil, err
	}
	f, err := root.OpenFile(path, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, nil, err
	}
	info, err := f.Stat()
	if err != nil {
		f.Close()
		return nil, nil, err
	}
	return f, info, nil
}

// handleRead identifies a path from rooted metadata before choosing directory, document or text access.
func (s *storageServer) handleRead(c *gin.Context) {
	var req readRequest
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8192)
	if err := c.ShouldBindJSON(&req); err != nil || (req.PageBytes != 0 && req.PageBytes < 256) {
		respondStorageFailure(c, 400, "读取参数无效")
		return
	}
	if req.Path == "" || req.Path == "/" || req.Path == "./" {
		req.Path = "."
	}
	if !fs.ValidPath(req.Path) {
		respondStorageFailure(c, 400, "需要规范的工作区相对路径")
		return
	}
	ws := c.GetString(ctxWorkspaceDirKey)
	f, info, err := openReadPath(ws, req.Path)
	if err != nil {
		abortStorageError(c, err)
		return
	}
	defer f.Close()
	version := fileVersion(info)
	if !info.IsDir() && !info.Mode().IsRegular() {
		abortStorageError(c, ErrNotRegularFile)
		return
	}
	if !info.IsDir() {
		switch strings.ToLower(filepath.Ext(req.Path)) {
		case ".png", ".jpg", ".jpeg":
			respondStorageFailure(c, http.StatusUnsupportedMediaType, "read 不支持读取图片")
			return
		case ".docx", ".pptx", ".xlsx", ".pdf":
			respondStorageSuccess(c, gin.H{"kind": readDocument, "path": req.Path, "version": version})
			return
		}
	}
	token := req.Cursor
	req.Cursor = ""
	selection := []any{"read", ws, req}
	pos, err := s.position(token, selection)
	if err != nil {
		abortStorageError(c, err)
		return
	}
	if token != "" && pos.Version != version {
		abortStorageError(c, ErrFileChanged)
		return
	}
	pos.Version = version
	var result gin.H
	var more bool
	if info.IsDir() {
		if req.StartLine != 0 || req.MaxLines != 0 || req.PageBytes != 0 {
			respondStorageFailure(c, 400, "目录读取使用 limit")
			return
		}
		limit := req.Limit
		if limit == 0 {
			limit = DefaultPageEntries
		}
		page, err := ListFilesPage(c.Request.Context(), ws, req.Path, int(pos.Offset), limit, version)
		if err != nil {
			abortStorageError(c, err)
			return
		}
		result = gin.H{"kind": readDirectory, "items": page.Items}
		pos.Offset = int64(page.NextOffset)
		more = page.HasMore
	} else {
		if req.Limit != 0 {
			respondStorageFailure(c, 400, "文本读取使用 maxLines 或 pageBytes")
			return
		}
		if pos.Line == 0 {
			pos.Line = max(1, req.StartLine)
			pos.Offset, err = lineOffset(c.Request.Context(), f, pos.Line)
			if err != nil {
				abortStorageError(c, err)
				return
			}
		}
		limit := req.PageBytes
		if limit == 0 {
			limit = DefaultPageBytes
		}
		page, err := ReadFilePage(ws, req.Path, pos.Offset, limit, version)
		if err != nil {
			abortStorageError(c, err)
			return
		}
		lines := req.MaxLines
		if lines == 0 {
			lines = 200
		}
		content := page.Content
		at := 0
		for n := 0; n < lines; n++ {
			index := strings.IndexByte(content[at:], '\n')
			if index < 0 {
				break
			}
			at += index + 1
			if n+1 == lines {
				content = content[:at]
			}
		}
		start := pos.Line
		offset := pos.Offset
		pos.Line += strings.Count(content, "\n")
		pos.Offset += int64(len(content))
		endLine := pos.Line
		if strings.HasSuffix(content, "\n") || content == "" {
			endLine--
		}
		result = gin.H{"kind": readText, "content": content, "startLine": start, "endLine": endLine, "offset": offset, "endOffset": pos.Offset}
		more = pos.Offset < info.Size()
	}
	var next *readRequest
	if more {
		req.Cursor = s.cursor(selection, pos)
		next = &req
	}
	result["path"] = req.Path
	result["version"] = version
	result["pagination"] = gin.H{"hasMore": more, "next": next}
	respondStorageSuccess(c, result)
}

// lineOffset scans only the prefix required for a first line-based request, even for long lines.
func lineOffset(ctx context.Context, f *os.File, line int) (int64, error) {
	var offset int64
	r := bufio.NewReaderSize(f, 32768)
	for current := 1; current < line; {
		if err := ctx.Err(); err != nil {
			return 0, err
		}
		data, err := r.ReadSlice('\n')
		offset += int64(len(data))
		if bytes.HasSuffix(data, []byte{'\n'}) {
			current++
		}
		if errors.Is(err, io.EOF) {
			return 0, ErrInvalidRange
		}
		if err != nil && !errors.Is(err, bufio.ErrBufferFull) {
			return 0, err
		}
	}
	return offset, nil
}
