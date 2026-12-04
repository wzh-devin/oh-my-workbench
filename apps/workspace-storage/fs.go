package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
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
	MaxRawWriteBytes int64 = 20 * 1024 * 1024
)

var (
	ErrInvalidRootKey = errors.New("invalid workspace root key")
	ErrPathEscape     = errors.New("path escapes workspace root")
	ErrFileTooLarge   = errors.New("file exceeds max size limit")
	ErrNotRegularFile = errors.New("target path is not a regular file")
	ErrBinaryFile     = errors.New("binary file cannot be read as UTF-8 text")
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

	trimmed := strings.TrimSpace(relPath)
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
	targetDir, err := ResolveSafePath(wsDir, relDir)
	if err != nil {
		return nil, err
	}
	realRoot, err := ResolveSafePath(wsDir, ".")
	if err != nil {
		return nil, err
	}

	dirEntries, err := os.ReadDir(targetDir)
	if err != nil {
		return nil, err
	}

	result := make([]FileEntry, 0, len(dirEntries))
	for _, entry := range dirEntries {
		childRel, err := filepath.Rel(realRoot, filepath.Join(targetDir, entry.Name()))
		if err != nil {
			continue
		}
		if _, err := ResolveSafePath(wsDir, childRel); err != nil {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		result = append(result, FileEntry{
			Name:  entry.Name(),
			Path:  filepath.ToSlash(childRel),
			IsDir: entry.IsDir(),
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
	data, err := readFileLimited(wsDir, relPath, MaxReadBytes)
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
	return readFileLimited(wsDir, relPath, MaxRawReadBytes)
}

func readFileLimited(wsDir, relPath string, limit int64) ([]byte, error) {
	targetPath, err := ResolveSafePath(wsDir, relPath)
	if err != nil {
		return nil, err
	}
	info, err := os.Stat(targetPath)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, ErrNotRegularFile
	}
	if info.Size() > limit {
		return nil, ErrFileTooLarge
	}
	return os.ReadFile(targetPath)
}

// WriteFileAtomic 在工作区内原子写入文件，自动创建父目录并通过临时文件 + Rename 替换。
func WriteFileAtomic(wsDir, relPath, content string) error {
	if int64(len(content)) > MaxWriteBytes {
		return ErrFileTooLarge
	}
	return writeFileBytesLimited(wsDir, relPath, []byte(content), MaxWriteBytes)
}

// WriteFileBytesAtomic 在工作区内原子写入二进制文件（图片、Office、PDF 等）。
func WriteFileBytesAtomic(wsDir, relPath string, data []byte) error {
	return writeFileBytesLimited(wsDir, relPath, data, MaxRawWriteBytes)
}

func writeFileBytesLimited(wsDir, relPath string, data []byte, limit int64) error {
	if int64(len(data)) > limit {
		return ErrFileTooLarge
	}
	targetPath, err := ResolveSafePath(wsDir, relPath)
	if err != nil {
		return err
	}

	parentDir := filepath.Dir(targetPath)
	if err := os.MkdirAll(parentDir, 0o750); err != nil {
		return err
	}

	tmpFile, err := os.CreateTemp(parentDir, ".omw-write-*")
	if err != nil {
		return err
	}
	tmpPath := tmpFile.Name()
	defer func() {
		if tmpPath != "" {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmpFile.Write(data); err != nil {
		_ = tmpFile.Close()
		return err
	}
	if err := tmpFile.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, targetPath); err != nil {
		return err
	}
	tmpPath = ""
	return nil
}