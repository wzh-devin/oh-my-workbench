package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/bmatcuk/doublestar/v4"
	"github.com/gin-gonic/gin"
)

const (
	searchFiles   = "files"
	searchContent = "content"
	searchCount   = "count"
	maxSearchFile = 4 << 20
)

type searchRequest struct {
	Path           string `json:"path,omitempty" binding:"max=1024"`
	Glob           string `json:"glob,omitempty" binding:"max=512"`
	Query          string `json:"query,omitempty" binding:"max=2048"`
	Regex          bool   `json:"regex,omitempty"`
	Output         string `json:"output,omitempty"`
	ContextLines   int    `json:"contextLines,omitempty" binding:"gte=0,lte=8"`
	IncludeIgnored bool   `json:"includeIgnored,omitempty"`
	Limit          int    `json:"limit,omitempty" binding:"gte=0,lte=200"`
	PageBytes      int    `json:"pageBytes,omitempty" binding:"gte=0,lte=32768"`
	Cursor         string `json:"cursor,omitempty" binding:"max=2048"`
}

type searchItem struct {
	Path      string `json:"path"`
	StartLine int    `json:"startLine,omitempty"`
	MatchLine int    `json:"matchLine,omitempty"`
	EndLine   int    `json:"endLine,omitempty"`
	Text      string `json:"text,omitempty"`
	Omitted   bool   `json:"omitted,omitempty"`
	Count     int    `json:"count,omitempty"`
}

// handleSearch searches a single file or walks a directory with the same matching and pagination rules.
func (s *storageServer) handleSearch(c *gin.Context) {
	var req searchRequest
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16384)
	if err := c.ShouldBindJSON(&req); err != nil {
		respondStorageFailure(c, 400, "搜索字段无效")
		return
	}
	if req.Path == "" {
		req.Path = "."
	}
	if req.Output == "" {
		req.Output = searchFiles
	}
	if !fs.ValidPath(req.Path) || (req.Query == "" && (req.Glob == "" || req.Regex || req.Output != searchFiles)) || (req.Output != searchContent && req.ContextLines != 0) || (req.Output != searchContent && req.Output != searchFiles && req.Output != searchCount) || !doublestar.ValidatePattern(req.Glob) || req.PageBytes > 0 && req.PageBytes < 256 {
		respondStorageFailure(c, 400, "搜索路径、glob、query 或输出选项无效")
		return
	}
	pattern := req.Query
	if !req.Regex {
		pattern = regexp.QuoteMeta(pattern)
	}
	re, err := regexp.Compile(pattern)
	if err != nil {
		respondStorageFailure(c, 400, "无效的 Go 正则表达式")
		return
	}
	if req.Limit == 0 {
		req.Limit = DefaultPageEntries
	}
	if req.PageBytes == 0 {
		req.PageBytes = DefaultPageBytes
	}
	ws := c.GetString(ctxWorkspaceDirKey)
	token := req.Cursor
	req.Cursor = ""
	selection := []any{"search", ws, req}
	pos, err := s.position(token, selection)
	if err != nil {
		abortStorageError(c, err)
		return
	}
	root, err := openWorkspaceRoot(ws)
	if err != nil {
		abortStorageError(c, err)
		return
	}
	defer root.Close()
	info, err := root.Lstat(req.Path)
	if err != nil {
		abortStorageError(c, err)
		return
	}
	if info.Mode()&fs.ModeSymlink != 0 {
		abortStorageError(c, ErrPathEscape)
		return
	}
	if !info.IsDir() && !info.Mode().IsRegular() {
		abortStorageError(c, ErrNotRegularFile)
		return
	}
	globRoot := req.Path
	if info.Mode().IsRegular() {
		globRoot = path.Dir(req.Path)
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 15*time.Second)
	defer cancel()
	results := []searchItem{}
	var seen int64
	used := 0
	more, incomplete := false, false
	// Use one result unit per file, count or merged context block. Stop after observing the next unit.
	add := func(item searchItem) error {
		seen++
		if seen <= pos.Offset {
			return nil
		}
		encoded, _ := json.Marshal(item)
		if len(results) == req.Limit || used+len(encoded) > req.PageBytes {
			if len(results) == 0 {
				return ErrFileTooLarge
			}
			more = true
			return fs.SkipAll
		}
		results = append(results, item)
		used += len(encoded)
		return nil
	}
	err = fs.WalkDir(root.FS(), req.Path, func(file string, entry fs.DirEntry, walkErr error) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			if !req.IncludeIgnored && file != req.Path {
				switch entry.Name() {
				case ".git", ".hg", ".svn", "node_modules", "dist", "build", "target", ".next":
					return fs.SkipDir
				}
			}
			return nil
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		if req.Glob != "" {
			matches, _ := doublestar.Match(req.Glob, strings.TrimPrefix(file, globRoot+"/"))
			if !matches {
				return nil
			}
		}
		if req.Query == "" {
			return add(searchItem{Path: file})
		}
		f, err := root.OpenFile(file, os.O_RDONLY|syscall.O_NONBLOCK, 0)
		if err != nil {
			return err
		}
		defer f.Close()
		fi, err := f.Stat()
		if err != nil {
			return err
		}
		if !fi.Mode().IsRegular() {
			return nil
		}
		if fi.Size() > maxSearchFile {
			incomplete = true
			return nil
		}
		data, err := io.ReadAll(io.LimitReader(f, maxSearchFile+1))
		if err != nil {
			return err
		}
		if len(data) > maxSearchFile {
			incomplete = true
			return nil
		}
		if bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
			return nil
		}
		return searchText(ctx, data, file, req, re, add)
	})
	if err != nil && !errors.Is(err, fs.SkipAll) {
		abortStorageError(c, err)
		return
	}
	var next *searchRequest
	if more {
		pos.Offset += int64(len(results))
		req.Cursor = s.cursor(selection, pos)
		next = &req
	}
	respondStorageSuccess(c, gin.H{"items": results, "incomplete": incomplete, "consistency": "best_effort", "pagination": gin.H{"hasMore": more, "next": next}})
}

// searchText merges matching line ranges before slicing their bounded UTF-8 previews.
func searchText(ctx context.Context, data []byte, file string, req searchRequest, re *regexp.Regexp, add func(searchItem) error) error {
	type block struct{ first, last, start, end, matchLine int }
	var pending block
	offsets := make([]int, req.ContextLines+1)
	count := 0
	flush := func() error {
		item := searchItem{Path: file, StartLine: pending.first, MatchLine: pending.matchLine, EndLine: pending.last}
		raw := data[pending.start:pending.end]
		// Allow for JSON escaping as well as the path and range metadata.
		budget := min(4096, max(0, (req.PageBytes-len(file)-140)/6))
		if len(raw) > budget {
			end := budget
			for end > 0 && !utf8.RuneStart(raw[end]) {
				end--
			}
			raw = raw[:end]
			item.Omitted = true
		}
		item.Text = string(raw)
		return add(item)
	}
	for line, start := 1, 0; start < len(data); line++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		end := len(data)
		if i := bytes.IndexByte(data[start:], '\n'); i >= 0 {
			end = start + i + 1
		}
		body := bytes.TrimSuffix(bytes.TrimSuffix(data[start:end], []byte{'\n'}), []byte{'\r'})
		offsets[(line-1)%len(offsets)] = start
		if pending.first != 0 && line-req.ContextLines > pending.last+1 {
			if err := flush(); err != nil {
				return err
			}
			pending = block{}
		}
		if re.Match(body) {
			switch req.Output {
			case searchFiles:
				return add(searchItem{Path: file})
			case searchCount:
				// Count occurrences without materializing an index pair for every match.
				re.ReplaceAllFunc(body, func([]byte) []byte { count++; return nil })
			case searchContent:
				if pending.first == 0 {
					first := max(1, line-req.ContextLines)
					pending = block{first: first, matchLine: line, start: offsets[(first-1)%len(offsets)]}
				}
				pending.last = line + req.ContextLines
			}
		}
		if pending.first != 0 && line <= pending.last {
			pending.end = end
			if end == len(data) {
				pending.last = line
			}
		}
		start = end
	}
	if pending.first != 0 {
		return flush()
	}
	if count != 0 {
		return add(searchItem{Path: file, Count: count})
	}
	return nil
}
