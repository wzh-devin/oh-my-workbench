package assets

import (
	"context"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"strings"

	minio "github.com/minio/minio-go/v7"
	_ "golang.org/x/image/bmp"
	_ "golang.org/x/image/webp"

	asset_domain "github.com/devin/oh-my-workbench-assets/api/internal/domain/assets"
	asset_dto "github.com/devin/oh-my-workbench-assets/api/internal/domain/dto/assets"
	"github.com/devin/oh-my-workbench-assets/api/internal/repository"
	s3_service "github.com/devin/oh-my-workbench-assets/api/internal/service/s3"
)

// OpenContent 每个 Range 请求都重查条目，不以 Blob ID 或远程 URL 绕过可见性。
// session 为登录会话标识，用于判断加锁资产的解锁租约；缩略图调用方传空串。
func (s *Service) OpenContent(ctx context.Context, userID, id int64, session string, preview, download bool) (asset_dto.Content, error) {
	recipe := ""
	if preview {
		recipe = asset_domain.RendererVersion
	}
	return s.OpenRendition(ctx, userID, id, session, recipe, download)
}

// OpenRendition distinguishes missing objects from storage failures before streaming a file.
func (s *Service) OpenRendition(ctx context.Context, userID, id int64, session, recipe string, download bool) (asset_dto.Content, error) {
	e, b, c, err := s.content(ctx, userID, id, session)
	if err != nil {
		return asset_dto.Content{}, err
	}
	key, version, size, contentType, etag := b.ObjectKey, b.ObjectVersionID, b.SizeBytes, e.ContentType, b.Etag
	if recipe != "" {
		p, err := s.repo.AssetPreview.Rendition(ctx, userID, b.ID, recipe, false, false)
		if err != nil || p.Status != "ready" {
			return asset_dto.Content{}, asset_domain.ErrNotFound
		}
		key, version, size, contentType, etag = p.ObjectKey, p.ObjectVersionID, p.SizeBytes, "application/pdf", "preview-"+asset_domain.FormatID(p.ID)
		if recipe == asset_domain.ThumbnailVersion {
			contentType = "image/webp"
			etag = "thumbnail-" + repository.AssetThumbnailView(p).Version
			e.Name = "thumbnail.webp"
		}
	}
	client, err := s.storage(ctx, c)
	if err != nil {
		return asset_dto.Content{}, err
	}
	object, err := client.GetObject(ctx, c.Bucket, key, minio.GetObjectOptions{VersionID: version})
	if err != nil {
		return asset_dto.Content{}, s.storageFailure(ctx, c, err)
	}
	success := false
	defer func() {
		if !success {
			_ = object.Close()
		}
	}()
	if _, err = object.Stat(); err != nil {
		if s3_service.ObjectMissing(err) {
			return asset_dto.Content{}, asset_domain.ErrNotFound
		}
		return asset_dto.Content{}, s.storageFailure(ctx, c, err)
	}
	if !download && strings.HasPrefix(contentType, "image/") {
		if size > 32<<20 {
			return asset_dto.Content{}, fmt.Errorf("%w：图片预览最大 32 MiB", asset_domain.ErrInvalid)
		}
		dimensions, _, err := image.DecodeConfig(io.LimitReader(object, 1<<20))
		if err != nil {
			if errors.Is(err, image.ErrFormat) {
				return asset_dto.Content{}, fmt.Errorf("%w：图片格式不受支持，请下载原文件", asset_domain.ErrInvalid)
			}
			return asset_dto.Content{}, fmt.Errorf("%w：无法读取图片尺寸，请下载原文件", asset_domain.ErrInvalid)
		}
		if dimensions.Width <= 0 || dimensions.Height <= 0 {
			return asset_dto.Content{}, fmt.Errorf("%w：图片尺寸无效，请下载原文件", asset_domain.ErrInvalid)
		}
		if int64(dimensions.Width) > 50_000_000/int64(dimensions.Height) {
			return asset_dto.Content{}, fmt.Errorf("%w：图片尺寸超过预览限制", asset_domain.ErrInvalid)
		}
		if _, err = object.Seek(0, io.SeekStart); err != nil {
			return asset_dto.Content{}, err
		}
	}
	if strings.Contains(contentType, "html") || strings.Contains(contentType, "svg") || (!strings.HasPrefix(contentType, "image/") && !strings.HasPrefix(contentType, "audio/") && !strings.HasPrefix(contentType, "video/") && contentType != "application/pdf") {
		contentType = "text/plain; charset=utf-8"
	}
	if download {
		contentType = "application/octet-stream"
	}
	config, err := s.storageConfig(c)
	if err != nil {
		return asset_dto.Content{}, err
	}
	success = true
	return asset_dto.Content{Reader: object, Name: e.Name, Type: contentType, ETag: etag, Size: size, ModifiedAt: b.CreatedAt,
		ConnectionID: c.ID, ConnectionVersion: c.Version, PublicEndpoint: c.PublicEndpoint, Storage: config, ObjectKey: key, ObjectVersionID: version}, nil
}
