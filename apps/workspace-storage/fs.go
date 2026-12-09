package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"unicode/utf8"
)

const (
	// MaxReadBytes 限制单次文本读取上限（512 KiB），防止大文件撑爆内存或模型上下文。
	MaxReadBytes int64 = 512 * 1024
	// MaxRawReadBytes 限制单次二进制读取上限（20 MiB），供图片与 Office/PDF 解析工具消费。
	MaxRawReadBytes int64 = 20 * 1024 * 1024
	// MaxWriteBytes 限制单次文本写入上限（2 MiB）。
	MaxWriteBytes int64 = 2 * 1024 * 1024
	// MaxRawWriteBytes 限制单次二进制上传写入上限（20 MiB），供图片与 Office/PDF 上传。
	MaxRawWriteBytes   int64 = 20 * 1024 * 1024
	DefaultPageEntries       = 50
	MaxPageEntries           = 200
	DefaultPageBytes         = 8 * 1024
	MaxPageBytes             = 32 * 1024
)

var (
	ErrInvalidRootKey = errors.New("invalid workspace root key")
	ErrPathEscape     = errors.New("path escapes workspace root")
	ErrFileTooLarge   = errors.New("file exceeds max size limit")
	ErrNotRegularFile = errors.New("target path is not a regular file")
	ErrBinaryFile     = errors.New("binary file cannot be read as UTF-8 text")
	ErrFileChanged    = errors.New("file changed; read it again")
	ErrInvalidRange   = errors.New("invalid page range")
	ErrInvalidCursor  = errors.New("invalid continuation cursor or selection")
	ErrEditConflict   = errors.New("old text must match exactly once")
)

// FileEntry 表示工作区目录树中的单个文件或目录节点。
type FileEntry struct {
	Name  string `json:"name"`
	Path  string `json:"path"` // 相对工作区根的路径，统一使用正斜杠
	IsDir bool   `json:"isDir"`
	Size  int64  `json:"size"`
}

// ValidateRootKey 严格限制工作区目录键字符集，阻断通过 rootKey 注入路径穿越。
func ValidateRootKey(rootKey string) error {
	if len(rootKey) == 0 || len(rootKey) > 120 {
		return ErrInvalidRootKey
	}
	for i := 0; i < len(rootKey); i++ {
		c := rootKey[i]
		isAlphaNum := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
		if !isAlphaNum && c != '_' && c != '-' {
			return ErrInvalidRootKey
		}
	}
	return nil
}

// ResolveSafePath 将不可信的相对路径解析为工作区内的安全绝对路径。
// 防护边界：拒绝绝对路径、空字节、目录穿越（..）及指向工作区外部的符号链接。
func ResolveSafePath(workspaceRoot, relPath string) (string, error) {
	if strings.TrimSpace(workspaceRoot) == "" {
		return "", ErrPathEscape
	}

	absRoot, err := filepath.Abs(workspaceRoot)
	if err != nil {
		return "", err
	}
	realRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		return "", err
	}

	trimmed := relPath
	if strings.ContainsRune(trimmed, '\x00') {
		return "", ErrPathEscape
	}
	if trimmed == "" || trimmed == "." {
		return realRoot, nil
	}
	if filepath.IsAbs(trimmed) {
		return "", ErrPathEscape
	}

	candidate := filepath.Join(realRoot, filepath.Clean(trimmed))
	if !isWithinRoot(realRoot, candidate) {
		return "", ErrPathEscape
	}

	// 目标已存在：直接验证解开符号链接后的真实路径
	realTarget, err := filepath.EvalSymlinks(candidate)
	if err == nil {
		if !isWithinRoot(realRoot, realTarget) {
			return "", ErrPathEscape
		}
		return realTarget, nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return "", err
	}

	// 目标尚不存在（如准备新建文件）：沿父目录向上找到第一个已存在的祖先目录并验证
	ancestor := filepath.Dir(candidate)
	for {
		realAncestor, ancestorErr := filepath.EvalSymlinks(ancestor)
		if ancestorErr == nil {
			if !isWithinRoot(realRoot, realAncestor) {
				return "", ErrPathEscape
			}
			tail, relErr := filepath.Rel(ancestor, candidate)
			if relErr != nil {
				return "", ErrPathEscape
			}
			finalPath := filepath.Join(realAncestor, tail)
			if !isWithinRoot(realRoot, finalPath) {
				return "", ErrPathEscape
			}
			return finalPath, nil
		}
		if !errors.Is(ancestorErr, os.ErrNotExist) {
			return "", ancestorErr
		}
		parent := filepath.Dir(ancestor)
		if parent == ancestor {
			return "", ErrPathEscape
		}
		ancestor = parent
	}
}

// isWithinRoot 使用 filepath.Rel 严格校验边界，避免 /ws_1 与 /ws_10 前缀误判。
func isWithinRoot(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)))
}

// ListTree 列出指定相对目录下的直接子项，目录优先排序，自动过滤越界软链。
func ListTree(wsDir, relDir string) ([]FileEntry, error) {
	root, err := openWorkspaceRoot(wsDir)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	targetDir, err := ResolveSafePath(root.Name(), relDir)
	if err != nil {
		return nil, err
	}
	relative, err := filepath.Rel(root.Name(), targetDir)
	if err != nil {
		return nil, err
	}

	dir, err := root.OpenFile(relative, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	dirEntries, err := dir.ReadDir(-1)
	if err != nil {
		return nil, err
	}

	result := make([]FileEntry, 0, len(dirEntries))
	for _, entry := range dirEntries {
		childRel := filepath.Join(relative, entry.Name())
		if _, err := ResolveSafePath(root.Name(), childRel); err != nil {
			continue
		}
		info, err := root.Stat(childRel)
		if err != nil {
			continue
		}
		result = append(result, FileEntry{
			Name:  entry.Name(),
			Path:  filepath.ToSlash(childRel),
			IsDir: info.IsDir(),
			Size:  info.Size(),
		})
	}

	sort.Slice(result, func(i, j int) bool {
		if result[i].IsDir != result[j].IsDir {
			return result[i].IsDir
		}
		return result[i].Name < result[j].Name
	})
	return result, nil
}

// ReadFileSafe 安全读取普通 UTF-8 文本文件，受 MaxReadBytes 保护并拦截二进制文件。
func ReadFileSafe(wsDir, relPath string) (string, error) {
	data, err := readFileLimited(wsDir, relPath, MaxReadBytes, "")
	if err != nil {
		return "", err
	}
	if bytes.IndexByte(data, 0) >= 0 || !utf8.Valid(data) {
		return "", ErrBinaryFile
	}
	return string(data), nil
}

// ReadFileBytesSafe 安全读取二进制文件（图片、Office、PDF 等），受 MaxRawReadBytes 保护。
func ReadFileBytesSafe(wsDir, relPath string) ([]byte, error) {
	return readFileLimited(wsDir, relPath, MaxRawReadBytes, "")
}

// readFileLimited 复用受约束根目录及有界读取，非普通文件不会阻塞打开。
func readFileLimited(wsDir, relPath string, limit int64, version string) ([]byte, error) {
	root, err := openWorkspaceRoot(wsDir)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	targetPath, err := ResolveSafePath(root.Name(), relPath)
	if err != nil {
		return nil, err
	}
	relative, err := filepath.Rel(root.Name(), targetPath)
	if err != nil {
		return nil, err
	}
	file, err := root.OpenFile(relative, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, ErrNotRegularFile
	}
	if version != "" && version != fileVersion(info) {
		return nil, ErrFileChanged
	}
	if info.Size() > limit {
		return nil, ErrFileTooLarge
	}
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err == nil && int64(len(data)) > limit {
		return nil, ErrFileTooLarge
	}
	if err == nil && version != "" {
		current, statErr := file.Stat()
		if statErr != nil {
			return nil, statErr
		}
		if fileVersion(current) != version {
			return nil, ErrFileChanged
		}
	}
	return data, err
}

// WriteFileAtomic 在工作区内原子写入文件，自动创建父目录并通过临时文件 + Rename 替换。
func WriteFileAtomic(wsDir, relPath, content string) error {
	_, err := writeFileAtomic(wsDir, relPath, strings.NewReader(content), MaxWriteBytes, publishOptions{})
	return err
}

type publishOptions struct {
	expected    os.FileInfo
	createOnly  bool
	inheritMode os.FileInfo
}

// writeFileAtomic publishes a complete temporary file by rename or no-clobber link.

func writeFileAtomic(wsDir, relPath string, input io.Reader, limit int64, opts publishOptions) (int64, error) {
	root, err := openWorkspaceRoot(wsDir)
	if err != nil {
		return 0, err
	}
	defer root.Close()
	target, err := ResolveSafePath(root.Name(), relPath)
	if err != nil {
		return 0, err
	}
	path, err := filepath.Rel(root.Name(), target)
	if err != nil {
		return 0, err
	}
	mode := os.FileMode(0o600)
	if opts.inheritMode != nil {
		mode = opts.inheritMode.Mode().Perm()
	}
	if info, err := root.Stat(path); err == nil {
		if opts.createOnly {
			return 0, os.ErrExist
		}
		if !info.Mode().IsRegular() {
			return 0, ErrNotRegularFile
		}
		mode = info.Mode().Perm()
	} else if !errors.Is(err, os.ErrNotExist) {
		return 0, err
	}
	parent := filepath.Dir(path)
	if err := root.MkdirAll(parent, 0o750); err != nil {
		return 0, err
	}
	tempPath := filepath.Join(parent, ".omw-write-"+rand.Text())
	temp, err := root.OpenFile(tempPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return 0, err
	}
	defer root.Remove(tempPath)
	// 明确保留已有文件权限，不受进程 umask 再次收窄。
	if err := temp.Chmod(mode); err != nil {
		temp.Close()
		return 0, err
	}
	count, copyErr := io.Copy(temp, io.LimitReader(input, limit+1))
	closeErr := temp.Close()
	if copyErr != nil {
		return 0, copyErr
	}
	if count > limit {
		return 0, ErrFileTooLarge
	}
	if closeErr != nil {
		return 0, closeErr
	}
	if expected := opts.expected; expected != nil {
		current, err := root.Stat(path)
		if err != nil || !os.SameFile(expected, current) || fileVersion(expected) != fileVersion(current) {
			return 0, ErrFileChanged
		}
	}
	// Link publishes the completed temporary file only if no destination exists.
	if opts.createOnly {
		return count, root.Link(tempPath, path)
	}
	if err := root.Rename(tempPath, path); err != nil {
		return 0, err
	}
	return count, nil
}

type DirectoryPage struct {
	Items      []FileEntry `json:"items"`
	NextOffset int         `json:"nextOffset"`
	HasMore    bool        `json:"hasMore"`
	Version    string      `json:"version"`
}

type FilePage struct {
	Content    string `json:"content"`
	Offset     int64  `json:"offset"`
	NextOffset int64  `json:"nextOffset"`
	HasMore    bool   `json:"hasMore"`
	Version    string `json:"version"`
}

// fileVersion 是续读与编辑使用的文件身份/元数据版本，不读取文件内容。
func fileVersion(info os.FileInfo) string {
	var inode uint64
	if stat, ok := info.Sys().(*syscall.Stat_t); ok {
		inode = stat.Ino
	}
	return fmt.Sprintf("%x-%x-%x", inode, info.Size(), info.ModTime().UnixNano())
}

// ListFilesPage 按目录原始顺序流式枚举，只保留当前页；目录变化时要求重新开始。
func ListFilesPage(ctx context.Context, wsDir, relPath string, offset, limit int, version string) (DirectoryPage, error) {
	page := DirectoryPage{Items: []FileEntry{}}
	root, err := openWorkspaceRoot(wsDir)
	if err != nil {
		return page, err
	}
	defer root.Close()
	target, err := ResolveSafePath(root.Name(), relPath)
	if err != nil {
		return page, err
	}
	path, err := filepath.Rel(root.Name(), target)
	if err != nil {
		return page, err
	}
	dir, err := root.OpenFile(path, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return page, err
	}
	defer dir.Close()
	info, err := dir.Stat()
	if err != nil {
		return page, err
	}
	if !info.IsDir() {
		return page, ErrNotRegularFile
	}
	page.Version = fileVersion(info)
	if version != "" && version != page.Version {
		return page, ErrFileChanged
	}
	scanned, used := 0, 0
scan:
	for {
		if err := ctx.Err(); err != nil {
			return page, err
		}
		entries, readErr := dir.ReadDir(128)
		for _, entry := range entries {
			if scanned < offset {
				scanned++
				continue
			}
			child := filepath.ToSlash(filepath.Join(path, entry.Name()))
			if _, err := ResolveSafePath(root.Name(), child); err != nil {
				if errors.Is(err, ErrPathEscape) || errors.Is(err, os.ErrNotExist) {
					scanned++
					continue
				}
				return page, err
			}
			entryInfo, err := root.Stat(child)
			if err != nil {
				if errors.Is(err, os.ErrNotExist) {
					scanned++
					continue
				}
				return page, err
			}
			item := FileEntry{Name: entry.Name(), Path: child, IsDir: entryInfo.IsDir(), Size: entryInfo.Size()}
			encoded, err := json.Marshal(item)
			if err != nil {
				return page, err
			}
			if len(encoded) > MaxPageBytes {
				return page, ErrFileTooLarge
			}
			if len(page.Items) == limit || used+len(encoded) > MaxPageBytes {
				page.HasMore = true
				break scan
			}
			page.Items = append(page.Items, item)
			used += len(encoded)
			scanned++
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return page, readErr
		}
	}
	current, err := dir.Stat()
	if err != nil {
		return page, err
	}
	if fileVersion(current) != page.Version {
		return page, ErrFileChanged
	}
	if scanned < offset {
		return page, ErrInvalidRange
	}
	page.NextOffset = scanned
	return page, nil
}

// ReadFilePage 按字节偏移读取有界 UTF-8 片段，续读偏移不会截断多字节字符。
func ReadFilePage(wsDir, relPath string, offset int64, limit int, version string) (FilePage, error) {
	page := FilePage{Offset: offset}
	root, err := openWorkspaceRoot(wsDir)
	if err != nil {
		return page, err
	}
	defer root.Close()
	target, err := ResolveSafePath(root.Name(), relPath)
	if err != nil {
		return page, err
	}
	path, err := filepath.Rel(root.Name(), target)
	if err != nil {
		return page, err
	}
	file, err := root.OpenFile(path, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return page, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return page, err
	}
	if !info.Mode().IsRegular() {
		return page, ErrNotRegularFile
	}
	page.Version = fileVersion(info)
	if version != "" && page.Version != version {
		return page, ErrFileChanged
	}
	if offset > info.Size() {
		return page, ErrInvalidRange
	}
	buffer := make([]byte, limit+utf8.UTFMax)
	count, err := file.ReadAt(buffer, offset)
	if err != nil && err != io.EOF {
		return page, err
	}
	if offset > 0 && count > 0 && !utf8.RuneStart(buffer[0]) {
		return page, ErrInvalidRange
	}
	end := min(count, limit)
	for end > 0 && end < count && !utf8.RuneStart(buffer[end]) {
		end--
	}
	data := buffer[:end]
	if (end == 0 && count > 0) || !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
		return page, ErrBinaryFile
	}
	current, err := file.Stat()
	if err != nil {
		return page, err
	}
	if fileVersion(current) != page.Version {
		return page, ErrFileChanged
	}
	page.Content = string(data)
	page.NextOffset = offset + int64(end)
	page.HasMore = page.NextOffset < info.Size()
	return page, nil
}

// EditFile 仅接受唯一匹配的文本替换；内部处理有大小上限，不向模型返回全文。
func EditFile(wsDir, path, oldText, newText, version string) (string, error) {
	root, err := openWorkspaceRoot(wsDir)
	if err != nil {
		return "", err
	}
	defer root.Close()
	target, err := ResolveSafePath(root.Name(), path)
	if err != nil {
		return "", err
	}
	relative, err := filepath.Rel(root.Name(), target)
	if err != nil {
		return "", err
	}
	file, err := root.OpenFile(relative, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return "", err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", ErrNotRegularFile
	}
	if fileVersion(info) != version {
		return "", ErrFileChanged
	}
	if info.Size() > MaxWriteBytes {
		return "", ErrFileTooLarge
	}
	data, err := io.ReadAll(io.LimitReader(file, MaxWriteBytes+1))
	if err != nil {
		return "", err
	}
	if int64(len(data)) > MaxWriteBytes {
		return "", ErrFileTooLarge
	}
	if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
		return "", ErrBinaryFile
	}
	text := string(data)
	if first := strings.Index(text, oldText); first < 0 || first != strings.LastIndex(text, oldText) {
		return "", ErrEditConflict
	}
	updated := strings.Replace(text, oldText, newText, 1)
	if _, err := writeFileAtomic(wsDir, path, strings.NewReader(updated), MaxWriteBytes, publishOptions{expected: info}); err != nil {
		return "", err
	}
	current, err := root.Stat(relative)
	if err != nil {
		return "", err
	}
	return fileVersion(current), nil
}

// openWorkspaceRoot 固定工作区身份，供读取、写入和删除共用安全根目录。
func openWorkspaceRoot(workspaceDir string) (*os.Root, error) {
	info, err := os.Lstat(workspaceDir)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, ErrPathEscape
	}
	realPath, err := filepath.EvalSymlinks(workspaceDir)
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(realPath)
	if err != nil {
		return nil, err
	}
	opened, err := root.Stat(".")
	if err != nil {
		root.Close()
		return nil, err
	}
	if !os.SameFile(info, opened) {
		root.Close()
		return nil, ErrPathEscape
	}
	return root, nil
}

// DeleteFiles 接收 handler 已校验的相对路径，整批复用工作区句柄。
// 删除非事务；递归过程中发生错误时，可能已删除部分内容。
func DeleteFiles(
	ctx context.Context,
	workspaceDir string,
	paths []string,
	recursive bool,
) ([]error, error) {
	root, err := openWorkspaceRoot(workspaceDir)
	if err != nil {
		return nil, err
	}
	defer root.Close()

	results := make([]error, len(paths))
	for index, path := range paths {
		if err := ctx.Err(); err != nil {
			results[index] = err
			continue
		}

		if recursive {
			results[index] = root.RemoveAll(path)
		} else {
			results[index] = root.Remove(path)
		}

		if errors.Is(results[index], os.ErrNotExist) {
			results[index] = nil
		}
	}

	return results, nil
}
