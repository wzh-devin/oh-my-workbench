package notes

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	note_domain "github.com/devin/oh-my-workbench/api/internal/domain/notes"
	settings_domain "github.com/devin/oh-my-workbench/api/internal/domain/settings"
)

const (
	AttachmentStorageKey = "notes.attachment_storage"
	MaxAttachmentBytes   = 25 << 20 // 25 MiB
)

const (
	AttachmentKindNone  = ""
	AttachmentKindLocal = "local"
	AttachmentKindS3    = "s3"
)

// AttachmentStore 抽象 S3 资产连接的校验与对象读写，避免笔记服务直接依赖资产实现。
type AttachmentStore interface {
	VerifyConnection(ctx context.Context, userID, connectionID int64) (string, error)
	PutAttachment(ctx context.Context, userID, connectionID int64, key, contentType string, body io.Reader, size int64) error
	GetAttachment(ctx context.Context, userID, connectionID int64, key string) (io.ReadCloser, string, int64, error)
}

type AttachmentStorageConfig struct {
	Kind         string `json:"kind"`
	LocalDir     string `json:"localDir,omitempty"`
	ConnectionID string `json:"connectionId,omitempty"`
	PathPrefix   string `json:"pathPrefix,omitempty"`
}

type AttachmentStorageView struct {
	Kind         string `json:"kind"`
	LocalDir     string `json:"localDir"`
	ConnectionID string `json:"connectionId"`
	PathPrefix   string `json:"pathPrefix"`
	Configured   bool   `json:"configured"`
	Version      int    `json:"version"`
}

type SaveAttachmentStorageInput struct {
	Kind         string `json:"kind"`
	LocalDir     string `json:"localDir"`
	ConnectionID string `json:"connectionId"`
	PathPrefix   string `json:"pathPrefix"`
	Version      int    `json:"version"`
}

type AttachmentUploadResult struct {
	URL         string `json:"url"`
	Name        string `json:"name"`
	ContentType string `json:"contentType"`
	Size        int64  `json:"size"`
	IsImage     bool   `json:"isImage"`
}

// AttachmentStorage 读取当前用户的笔记附件默认转存存储配置。
func (s *Service) AttachmentStorage(ctx context.Context, userID int64) (AttachmentStorageView, error) {
	record, err := s.repo.SystemSetting.Get(ctx, userID, AttachmentStorageKey)
	if err != nil {
		return AttachmentStorageView{}, err
	}
	if record.ID == 0 || len(record.Value) == 0 {
		return AttachmentStorageView{Kind: AttachmentKindNone, Configured: false, Version: 0}, nil
	}
	var cfg AttachmentStorageConfig
	if err := json.Unmarshal(record.Value, &cfg); err != nil {
		return AttachmentStorageView{Kind: AttachmentKindNone, Configured: false, Version: record.Version}, nil
	}
	configured := (cfg.Kind == AttachmentKindLocal && strings.TrimSpace(cfg.LocalDir) != "") ||
		(cfg.Kind == AttachmentKindS3 && strings.TrimSpace(cfg.ConnectionID) != "")
	return AttachmentStorageView{
		Kind:         cfg.Kind,
		LocalDir:     cfg.LocalDir,
		ConnectionID: cfg.ConnectionID,
		PathPrefix:   cfg.PathPrefix,
		Configured:   configured,
		Version:      record.Version,
	}, nil
}

// SaveAttachmentStorage 校验并保存当前用户的笔记附件默认转存存储配置。
func (s *Service) SaveAttachmentStorage(ctx context.Context, userID int64, input SaveAttachmentStorageInput) (AttachmentStorageView, error) {
	cfg := AttachmentStorageConfig{
		Kind:         strings.TrimSpace(input.Kind),
		LocalDir:     strings.TrimSpace(input.LocalDir),
		ConnectionID: strings.TrimSpace(input.ConnectionID),
		PathPrefix:   cleanPrefix(input.PathPrefix),
	}
	switch cfg.Kind {
	case AttachmentKindNone:
		cfg.LocalDir = ""
		cfg.ConnectionID = ""
		cfg.PathPrefix = ""
	case AttachmentKindLocal:
		if cfg.LocalDir == "" || !filepath.IsAbs(cfg.LocalDir) || strings.ContainsRune(cfg.LocalDir, 0) {
			return AttachmentStorageView{}, note_domain.ErrStorageInvalid
		}
		cleaned := filepath.Clean(cfg.LocalDir)
		if err := os.MkdirAll(cleaned, 0o755); err != nil {
			return AttachmentStorageView{}, note_domain.ErrStorageInvalid
		}
		cfg.LocalDir = cleaned
		cfg.ConnectionID = ""
		cfg.PathPrefix = ""
	case AttachmentKindS3:
		if s.attachments == nil || cfg.ConnectionID == "" {
			return AttachmentStorageView{}, note_domain.ErrStorageInvalid
		}
		connID, err := strconv.ParseInt(cfg.ConnectionID, 10, 64)
		if err != nil || connID <= 0 {
			return AttachmentStorageView{}, note_domain.ErrStorageInvalid
		}
		if _, err := s.attachments.VerifyConnection(ctx, userID, connID); err != nil {
			return AttachmentStorageView{}, note_domain.ErrStorageInvalid
		}
		if strings.Contains(input.PathPrefix, "..") {
			return AttachmentStorageView{}, note_domain.ErrStorageInvalid
		}
		cfg.LocalDir = ""
	default:
		return AttachmentStorageView{}, note_domain.ErrStorageInvalid
	}

	raw, err := json.Marshal(cfg)
	if err != nil {
		return AttachmentStorageView{}, err
	}
	if _, err := s.repo.SystemSetting.Save(ctx, userID, AttachmentStorageKey, raw, input.Version); err != nil {
		if errors.Is(err, settings_domain.ErrConflict) {
			return AttachmentStorageView{}, note_domain.ErrConflict
		}
		return AttachmentStorageView{}, err
	}
	return s.AttachmentStorage(ctx, userID)
}

// UploadAttachment 按用户配置的默认转存存储上传粘贴/拖入的图片或文件。
func (s *Service) UploadAttachment(ctx context.Context, userID int64, fileName, contentType string, body io.Reader, size int64) (AttachmentUploadResult, error) {
	view, err := s.AttachmentStorage(ctx, userID)
	if err != nil {
		return AttachmentUploadResult{}, err
	}
	if !view.Configured {
		return AttachmentUploadResult{}, note_domain.ErrStorageNotConfigured
	}
	if size <= 0 || size > MaxAttachmentBytes {
		return AttachmentUploadResult{}, note_domain.ErrInvalid
	}

	safeName := sanitizeAttachmentName(fileName)
	head := make([]byte, 512)
	n, readErr := io.ReadFull(body, head)
	if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
		return AttachmentUploadResult{}, readErr
	}
	head = head[:n]
	if contentType == "" || contentType == "application/octet-stream" {
		if extType := mime.TypeByExtension(filepath.Ext(safeName)); extType != "" {
			contentType = extType
		} else if len(head) > 0 {
			contentType = http.DetectContentType(head)
		} else {
			contentType = "application/octet-stream"
		}
	}
	fullReader := io.MultiReader(bytes.NewReader(head), body)
	key, err := buildAttachmentKey(safeName)
	if err != nil {
		return AttachmentUploadResult{}, err
	}
	isImage := strings.HasPrefix(strings.ToLower(contentType), "image/")

	switch view.Kind {
	case AttachmentKindLocal:
		target, err := safeLocalPath(view.LocalDir, key)
		if err != nil {
			return AttachmentUploadResult{}, note_domain.ErrStorageInvalid
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return AttachmentUploadResult{}, err
		}
		file, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
		if err != nil {
			return AttachmentUploadResult{}, err
		}
		written, copyErr := io.Copy(file, fullReader)
		closeErr := file.Close()
		if copyErr != nil {
			_ = os.Remove(target)
			return AttachmentUploadResult{}, copyErr
		}
		if closeErr != nil {
			return AttachmentUploadResult{}, closeErr
		}
		return AttachmentUploadResult{
			URL:         "/api/notes/attachments/local/" + escapePathSegments(key),
			Name:        safeName,
			ContentType: contentType,
			Size:        written,
			IsImage:     isImage,
		}, nil

	case AttachmentKindS3:
		if s.attachments == nil {
			return AttachmentUploadResult{}, note_domain.ErrStorageNotConfigured
		}
		connID, err := strconv.ParseInt(view.ConnectionID, 10, 64)
		if err != nil || connID <= 0 {
			return AttachmentUploadResult{}, note_domain.ErrStorageInvalid
		}
		objectKey := key
		if view.PathPrefix != "" {
			objectKey = view.PathPrefix + "/" + key
		}
		if err := s.attachments.PutAttachment(ctx, userID, connID, objectKey, contentType, fullReader, size); err != nil {
			return AttachmentUploadResult{}, err
		}
		return AttachmentUploadResult{
			URL:         "/api/notes/attachments/s3/" + view.ConnectionID + "/" + escapePathSegments(objectKey),
			Name:        safeName,
			ContentType: contentType,
			Size:        size,
			IsImage:     isImage,
		}, nil

	default:
		return AttachmentUploadResult{}, note_domain.ErrStorageNotConfigured
	}
}

// OpenLocalAttachment 从用户配置的本地目录安全读取附件文件。
func (s *Service) OpenLocalAttachment(ctx context.Context, userID int64, key string) (io.ReadCloser, string, int64, string, error) {
	view, err := s.AttachmentStorage(ctx, userID)
	if err != nil {
		return nil, "", 0, "", err
	}
	if view.Kind != AttachmentKindLocal || view.LocalDir == "" {
		return nil, "", 0, "", note_domain.ErrNotFound
	}
	target, err := safeLocalPath(view.LocalDir, key)
	if err != nil {
		return nil, "", 0, "", note_domain.ErrInvalid
	}
	file, err := os.Open(target)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, "", 0, "", note_domain.ErrNotFound
		}
		return nil, "", 0, "", err
	}
	info, err := file.Stat()
	if err != nil || info.IsDir() {
		_ = file.Close()
		return nil, "", 0, "", note_domain.ErrNotFound
	}
	contentType := mime.TypeByExtension(filepath.Ext(target))
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	return file, contentType, info.Size(), filepath.Base(target), nil
}

// OpenS3Attachment 通过用户的 S3 连接代理读取笔记附件。
func (s *Service) OpenS3Attachment(ctx context.Context, userID, connectionID int64, key string) (io.ReadCloser, string, int64, string, error) {
	if s.attachments == nil {
		return nil, "", 0, "", note_domain.ErrNotFound
	}
	cleaned := strings.TrimLeft(path.Clean("/"+key), "/")
	if cleaned == "" || strings.Contains(cleaned, "..") {
		return nil, "", 0, "", note_domain.ErrInvalid
	}
	stream, contentType, size, err := s.attachments.GetAttachment(ctx, userID, connectionID, cleaned)
	if err != nil {
		return nil, "", 0, "", err
	}
	if contentType == "" {
		contentType = mime.TypeByExtension(path.Ext(cleaned))
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	return stream, contentType, size, path.Base(cleaned), nil
}

func cleanPrefix(raw string) string {
	return strings.Trim(strings.TrimSpace(raw), "/")
}

func sanitizeAttachmentName(name string) string {
	base := filepath.Base(strings.TrimSpace(name))
	if base == "" || base == "." || base == "/" || base == `\` {
		return "attachment.bin"
	}
	var b strings.Builder
	for _, r := range base {
		if r < 32 || strings.ContainsRune(`<>:"/\|?*`, r) {
			b.WriteByte('_')
		} else {
			b.WriteRune(r)
		}
	}
	out := strings.TrimSpace(b.String())
	if out == "" {
		return "attachment.bin"
	}
	if len(out) > 120 {
		ext := filepath.Ext(out)
		out = out[:120-len(ext)] + ext
	}
	return out
}

func buildAttachmentKey(safeName string) (string, error) {
	token := make([]byte, 6)
	if _, err := rand.Read(token); err != nil {
		return "", err
	}
	now := time.Now().UTC()
	return path.Join(now.Format("2006"), now.Format("01"), hex.EncodeToString(token)+"-"+safeName), nil
}

func safeLocalPath(rootDir, key string) (string, error) {
	cleanedKey := strings.TrimLeft(path.Clean("/"+key), "/")
	if cleanedKey == "" || strings.Contains(cleanedKey, "..") {
		return "", note_domain.ErrInvalid
	}
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return "", err
	}
	target := filepath.Join(absRoot, filepath.FromSlash(cleanedKey))
	rel, err := filepath.Rel(absRoot, target)
	if err != nil || rel == "." || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
		return "", note_domain.ErrInvalid
	}
	return target, nil
}

func escapePathSegments(key string) string {
	parts := strings.Split(strings.TrimLeft(key, "/"), "/")
	for i, part := range parts {
		parts[i] = url.PathEscape(part)
	}
	return strings.Join(parts, "/")
}
