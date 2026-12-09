package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
)

const (
	patchAdd    = "add"
	patchUpdate = "update"
	patchMove   = "move"
	patchDelete = "delete"
)

type patchVersion struct {
	Path    string `json:"path"`
	Version string `json:"version"`
}
type patchOp struct {
	action, path, dest, content string
	hunks                       [][]string
	expected                    os.FileInfo
}
type patchReceipt struct {
	Path               string `json:"path"`
	Action             string `json:"action"`
	Destination        string `json:"destination,omitempty"`
	Applied            bool   `json:"applied"`
	DestinationCreated bool   `json:"destinationCreated,omitempty"`
	Code               int    `json:"code"`
	Message            string `json:"message"`
}

// parsePatch accepts file sections and exact, ordered context hunks. Each path belongs to a single operation.
func parsePatch(patch string) ([]patchOp, error) {
	if strings.ContainsRune(patch, 0) {
		return nil, ErrBinaryFile
	}
	lines := strings.Split(strings.TrimSuffix(strings.ReplaceAll(patch, "\r\n", "\n"), "\n"), "\n")
	if len(lines) < 3 || lines[0] != "*** Begin Patch" || lines[len(lines)-1] != "*** End Patch" {
		return nil, errors.New("补丁缺少 Begin/End Patch")
	}
	lines = lines[1 : len(lines)-1]
	used := map[string]bool{}
	claim := func(p string) bool {
		if p == "." || !fs.ValidPath(p) || len(p) > 1024 || strings.ContainsAny(p, "\\\x00") || used[p] {
			return false
		}
		for prior := range used {
			if strings.HasPrefix(prior, p+"/") || strings.HasPrefix(p, prior+"/") {
				return false
			}
		}
		used[p] = true
		return true
	}
	var ops []patchOp
	for i := 0; i < len(lines); {
		header := lines[i]
		i++
		op := patchOp{}
		switch {
		case strings.HasPrefix(header, "*** Add File: "):
			op.action = patchAdd
			op.path = strings.TrimPrefix(header, "*** Add File: ")
		case strings.HasPrefix(header, "*** Delete File: "):
			op.action = patchDelete
			op.path = strings.TrimPrefix(header, "*** Delete File: ")
		case strings.HasPrefix(header, "*** Update File: "):
			op.action = patchUpdate
			op.path = strings.TrimPrefix(header, "*** Update File: ")
		default:
			return nil, errors.New("补丁文件头无效")
		}
		if !claim(op.path) || len(ops) >= 20 {
			return nil, errors.New("最多 20 个文件操作，路径必须规范且唯一")
		}
		if op.action == patchUpdate && i < len(lines) && strings.HasPrefix(lines[i], "*** Move to: ") {
			op.action = patchMove
			op.dest = strings.TrimPrefix(lines[i], "*** Move to: ")
			i++
			if !claim(op.dest) {
				return nil, errors.New("移动目标无效或重复")
			}
		}
		first := i
		for i < len(lines) && !strings.HasPrefix(lines[i], "*** ") {
			i++
		}
		body := lines[first:i]
		switch op.action {
		case patchDelete:
			if len(body) != 0 {
				return nil, errors.New("删除段不能携带正文")
			}
		case patchAdd:
			var content strings.Builder
			for _, line := range body {
				if !strings.HasPrefix(line, "+") {
					return nil, errors.New("新增行应以 + 开头")
				}
				content.WriteString(line[1:])
				content.WriteByte('\n')
			}
			op.content = content.String()
		default:
			for len(body) > 0 {
				if body[0] != "@@" {
					return nil, errors.New("每个修改块以单独一行 @@ 开头")
				}
				body = body[1:]
				j := 0
				for j < len(body) && body[j] != "@@" {
					if len(body[j]) == 0 || !strings.ContainsRune(" +-", rune(body[j][0])) {
						return nil, errors.New("修改行需要上下文、+ 或 - 前缀")
					}
					j++
				}
				if j == 0 {
					return nil, errors.New("空修改块")
				}
				op.hunks = append(op.hunks, body[:j])
				body = body[j:]
			}
			if op.action == patchUpdate && len(op.hunks) == 0 {
				return nil, errors.New("缺少修改块")
			}
		}
		ops = append(ops, op)
	}
	return ops, nil
}

// editHunks locates each hunk uniquely in the original text, retains untouched bytes, and never chains new matches.
func editHunks(ctx context.Context, text string, hunks [][]string) (string, error) {
	var lines []string
	if text != "" {
		lines = strings.SplitAfter(text, "\n")
		if lines[len(lines)-1] == "" {
			lines = lines[:len(lines)-1]
		}
	}
	eol := "\n"
	if i := strings.IndexByte(text, '\n'); i > 0 && text[i-1] == '\r' {
		eol = "\r\n"
	}
	var result strings.Builder
	previous := 0
	for _, hunk := range hunks {
		var old []string
		for _, l := range hunk {
			if l[0] != '+' {
				old = append(old, l[1:])
			}
		}
		if len(old) == 0 && len(lines) == 0 && len(hunks) == 1 {
			for _, l := range hunk {
				result.WriteString(l[1:])
				result.WriteString(eol)
			}
			continue
		}
		if len(old) == 0 {
			return "", ErrEditConflict
		}
		match := -1
		for i := previous; i+len(old) <= len(lines); i++ {
			if err := ctx.Err(); err != nil {
				return "", err
			}
			same := true
			for j, want := range old {
				if strings.TrimSuffix(strings.TrimSuffix(lines[i+j], "\n"), "\r") != want {
					same = false
					break
				}
			}
			if same {
				if match >= 0 {
					return "", ErrEditConflict
				}
				match = i
			}
		}
		if match < 0 {
			return "", ErrEditConflict
		}
		for _, l := range lines[previous:match] {
			result.WriteString(l)
		}
		at := match
		for _, l := range hunk {
			switch l[0] {
			case ' ':
				result.WriteString(lines[at])
				if !strings.HasSuffix(lines[at], "\n") {
					result.WriteString(eol)
				}
				at++
			case '-':
				at++
			case '+':
				result.WriteString(l[1:])
				result.WriteString(eol)
			}
		}
		previous = at
	}
	for _, l := range lines[previous:] {
		result.WriteString(l)
	}
	out := result.String()
	if text != "" && previous == len(lines) && !strings.HasSuffix(text, "\n") {
		out = strings.TrimSuffix(out, eol)
	}
	if int64(len(out)) > MaxWriteBytes {
		return "", ErrFileTooLarge
	}
	return out, nil
}

// patchInfo rejects aliases and special files before checking the caller's version.
func patchInfo(root *os.Root, p string, creating bool) (os.FileInfo, error) {
	for dir := path.Dir(p); dir != "."; dir = path.Dir(dir) {
		info, err := root.Lstat(dir)
		if os.IsNotExist(err) && creating {
			continue
		}
		if err != nil {
			return nil, err
		}
		if !info.IsDir() {
			return nil, ErrPathEscape
		}
	}
	info, err := root.Lstat(p)
	if creating {
		if os.IsNotExist(err) {
			return nil, nil
		}
		if err == nil {
			return nil, os.ErrExist
		}
	}
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, ErrNotRegularFile
	}
	return info, nil
}

// prepare validates one section against its original file and builds the bytes to publish.
func (op *patchOp) prepare(ctx context.Context, root *os.Root, version string) error {
	info, err := patchInfo(root, op.path, op.action == patchAdd)
	if err != nil {
		return err
	}
	if op.action == patchAdd {
		if int64(len(op.content)) > MaxWriteBytes {
			return ErrFileTooLarge
		}
		return nil
	}
	if fileVersion(info) != version {
		return ErrFileChanged
	}
	op.expected = info
	if op.action == patchDelete {
		return nil
	}
	if op.dest != "" {
		if _, err = patchInfo(root, op.dest, true); err != nil {
			return err
		}
	}
	data, err := readFileLimited(root.Name(), op.path, MaxWriteBytes, version)
	if err != nil {
		return err
	}
	if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
		return ErrBinaryFile
	}
	op.content, err = editHunks(ctx, string(data), op.hunks)
	return err
}

// publish applies one validated operation; a move records its destination before attempting source removal.
func (op *patchOp) publish(root *os.Root, receipt *patchReceipt) error {
	source := op.path
	if op.expected != nil {
		current, err := patchInfo(root, source, false)
		if err != nil {
			return err
		}
		if fileVersion(current) != fileVersion(op.expected) {
			return ErrFileChanged
		}
	}
	content := strings.NewReader(op.content)
	switch op.action {
	case patchAdd:
		_, err := writeFileAtomic(root.Name(), source, content, MaxWriteBytes, publishOptions{createOnly: true})
		return err
	case patchUpdate:
		_, err := writeFileAtomic(root.Name(), source, content, MaxWriteBytes, publishOptions{expected: op.expected})
		return err
	case patchMove:
		_, err := writeFileAtomic(root.Name(), op.dest, content, MaxWriteBytes, publishOptions{createOnly: true, inheritMode: op.expected})
		if err != nil {
			return err
		}
		receipt.DestinationCreated = true
		current, err := root.Lstat(source)
		if err != nil {
			return err
		}
		if fileVersion(current) != fileVersion(op.expected) {
			return ErrFileChanged
		}
	}
	return root.Remove(source)
}

// handlePatch preflights every section under the storage mutation lock; publication returns ordered per-file receipts.
func (s *storageServer) handlePatch(c *gin.Context) {
	var req struct {
		Patch    string         `json:"patch" binding:"required"`
		Versions []patchVersion `json:"versions" binding:"max=20"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<20)
	if err := c.ShouldBindJSON(&req); err != nil {
		respondStorageFailure(c, 400, "补丁参数无效或超限")
		return
	}
	ops, err := parsePatch(req.Patch)
	if err != nil {
		respondStorageFailure(c, 400, err.Error())
		return
	}
	versions := map[string]string{}
	for _, v := range req.Versions {
		if v.Version == "" || versions[v.Path] != "" {
			respondStorageFailure(c, 400, "版本清单无效")
			return
		}
		versions[v.Path] = v.Version
	}
	s.mutationMu.Lock()
	defer s.mutationMu.Unlock()
	ws := c.GetString(ctxWorkspaceDirKey)
	root, err := openWorkspaceRoot(ws)
	if err != nil {
		abortStorageError(c, err)
		return
	}
	defer root.Close()
	ctx, cancel := context.WithTimeout(c.Request.Context(), 30*time.Second)
	defer cancel()
	for i := range ops {
		op := &ops[i]
		version := versions[op.path]
		if op.action != patchAdd {
			if version == "" {
				respondStorageFailure(c, 400, fmt.Sprintf("versions 缺少 %q 的版本。请在 versions 数组中传入 read 返回的 path 和 version。", op.path))
				return
			}
			delete(versions, op.path)
		}
		if err := op.prepare(ctx, root, version); err != nil {
			abortStorageError(c, err)
			return
		}
	}
	if len(versions) > 0 {
		respondStorageFailure(c, 400, "版本清单含有多余路径")
		return
	}
	results := make([]patchReceipt, 0, len(ops))
	complete := true
	for _, op := range ops {
		rec := patchReceipt{Action: op.action, Path: op.path, Destination: op.dest}
		if !complete {
			rec.Code = http.StatusFailedDependency
			rec.Message = "未执行"
		} else {
			err := ctx.Err()
			if err == nil {
				err = op.publish(root, &rec)
			}
			rec.Applied = err == nil
			rec.Code, rec.Message = storageErrorResponse(err)
			complete = rec.Applied
		}
		results = append(results, rec)
	}
	respondStorageSuccess(c, gin.H{"complete": complete, "results": results})
}
