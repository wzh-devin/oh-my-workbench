package assets

import (
	"context"
	"io"
	"strings"

	minio "github.com/minio/minio-go/v7"

	asset_domain "github.com/devin/oh-my-workbench/api/internal/domain/assets"
)

// VerifyConnection 确认指定存储连接归属当前用户且已启用。
func (s *Service) VerifyConnection(ctx context.Context, userID, connectionID int64) (string, error) {
	conn, err := s.repo.AssetConnection.Connection(ctx, userID, connectionID)
	if err != nil {
		return "", err
	}
	if !conn.Enabled {
		return "", asset_domain.ErrDisabled
	}
	return conn.Name, nil
}

// PutAttachment 使用已有 S3 存储连接上传笔记附件对象。
func (s *Service) PutAttachment(ctx context.Context, userID, connectionID int64, key, contentType string, body io.Reader, size int64) error {
	conn, err := s.repo.AssetConnection.Connection(ctx, userID, connectionID)
	if err != nil {
		return err
	}
	if !conn.Enabled {
		return asset_domain.ErrDisabled
	}
	client, err := s.storage(ctx, conn)
	if err != nil {
		return err
	}
	fullKey := joinObjectKey(conn.Prefix, key)
	_, err = client.PutObject(ctx, conn.Bucket, fullKey, body, size, minio.PutObjectOptions{ContentType: contentType})
	return storageError(err)
}

// GetAttachment 通过已有 S3 存储连接读取笔记附件流与元信息。
func (s *Service) GetAttachment(ctx context.Context, userID, connectionID int64, key string) (io.ReadCloser, string, int64, error) {
	conn, err := s.repo.AssetConnection.Connection(ctx, userID, connectionID)
	if err != nil {
		return nil, "", 0, err
	}
	client, err := s.storage(ctx, conn)
	if err != nil {
		return nil, "", 0, err
	}
	fullKey := joinObjectKey(conn.Prefix, key)
	obj, err := client.GetObject(ctx, conn.Bucket, fullKey, minio.GetObjectOptions{})
	if err != nil {
		return nil, "", 0, storageError(err)
	}
	info, err := obj.Stat()
	if err != nil {
		_ = obj.Close()
		return nil, "", 0, storageError(err)
	}
	return obj, info.ContentType, info.Size, nil
}

func joinObjectKey(prefix, key string) string {
	p := strings.Trim(strings.TrimSpace(prefix), "/")
	k := strings.TrimLeft(strings.TrimSpace(key), "/")
	if p == "" {
		return k
	}
	return p + "/" + k
}
