package assets

import (
	"context"
	"crypto/cipher"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/net/proxy"

	asset_domain "github.com/devin/oh-my-workbench-assets/api/internal/domain/assets"
	asset_req "github.com/devin/oh-my-workbench-assets/api/internal/domain/req/assets"
	"github.com/devin/oh-my-workbench-assets/api/internal/platform/outbound"
	"github.com/devin/oh-my-workbench-assets/api/internal/repository"
	s3_service "github.com/devin/oh-my-workbench-assets/api/internal/service/s3"
	"github.com/devin/oh-my-workbench-assets/api/internal/shared/credentialkey"
)

var (
	hashPattern   = regexp.MustCompile(`^[a-f0-9]{64}$`)
	bucketPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`)
)

type Options struct {
	EncryptionKey, ConverterURL string
	Dialer                      proxy.ContextDialer
	Routes                      *outbound.Routes
}

type Service struct {
	*repository.AssetAccessRepository
	repo *repository.Store

	cipher          cipher.AEAD
	converterURL    string
	dialer          proxy.ContextDialer
	objects         *s3_service.Service
	converterClient *http.Client
	routes          *outbound.Routes
	thumbnailCursor int64 // 仅旧文件补齐协程读写；当前页入队不依赖此游标。
}

// NewService initializes storage and enables conversion only when configured.
func NewService(repo *repository.Store, options Options) (*Service, error) {
	s := &Service{AssetAccessRepository: &repo.AssetAccess, repo: repo, converterURL: strings.TrimRight(options.ConverterURL, "/")}
	s.dialer = options.Dialer
	if s.dialer == nil {
		s.dialer = &net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}
	}
	converterTransport := http.DefaultTransport.(*http.Transport).Clone()
	converterTransport.Proxy = nil
	converterTransport.DialContext = s.dialer.DialContext
	s.converterClient = &http.Client{Transport: converterTransport, Timeout: 60 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	s.routes = options.Routes
	if s.routes == nil {
		s.routes = outbound.NewRoutes(nil, s.dialer)
	}
	s.objects = s3_service.NewService(s.routes, s.dialer)
	key, err := credentialkey.Decode(options.EncryptionKey)
	if err != nil {
		return nil, fmt.Errorf("工作台凭证密钥初始化失败: %w", err)
	}
	if len(key) != 0 {
		s.cipher, err = credentialkey.NewCipher(key)
		if err != nil {
			return nil, err
		}
	}
	if s.converterURL != "" {
		if _, err := s3_service.EndpointURL(s.converterURL); err != nil {
			return nil, fmt.Errorf("Office 转换服务地址无效: %w", err)
		}
	}
	return s, nil
}

func validPrefix(value string) bool {
	if !asset_domain.ValidText(value, 200) || strings.Trim(value, "/") != value {
		return false
	}
	for _, segment := range strings.Split(value, "/") {
		if !asset_domain.ValidName(segment) {
			return false
		}
	}
	return true
}

// SaveConnection 保存连接配置，切换已使用的存储目标需确认当前版本，不迁移对象。
func (s *Service) SaveConnection(ctx context.Context, userID, id int64, input asset_req.SaveConnectionRequest) (repository.AssetConnection, error) {
	input.Name = strings.TrimSpace(input.Name)
	input.PublicEndpoint = strings.TrimSpace(input.PublicEndpoint)
	if input.AddressingStyle == "" {
		input.AddressingStyle = "path"
	}
	if input.AddressingStyle != "path" && input.AddressingStyle != "virtual" {
		return repository.AssetConnection{}, asset_domain.ErrInvalid
	}
	if input.PublicEndpoint != "" {
		publicURL, err := s3_service.EndpointURL(input.PublicEndpoint)
		if err != nil || !s3_service.ValidEndpoint(publicURL) {
			return repository.AssetConnection{}, asset_domain.ErrEndpoint
		}
		input.PublicEndpoint = publicURL.String()
	}
	u, err := s3_service.EndpointURL(input.Endpoint)
	if err != nil || !asset_domain.ValidText(input.Name, 100) || !bucketPattern.MatchString(input.Bucket) || strings.Contains(input.Bucket, "..") || len(input.Region) > 64 || !validPrefix(input.Prefix) {
		return repository.AssetConnection{}, asset_domain.ErrInvalid
	}
	if s.cipher == nil {
		return repository.AssetConnection{}, asset_domain.ErrDisabled
	}
	if !s3_service.ValidEndpoint(u) {
		return repository.AssetConnection{}, asset_domain.ErrEndpoint
	}
	var saved repository.AssetConnection
	err = s.repo.AssetEntry.Write(ctx, userID, func(r *repository.Store) error {
		c := repository.AssetConnection{AssetBase: repository.NewAssetBase(userID), Version: 1, Enabled: input.Enabled}
		if id != 0 {
			var err error
			c, err = r.AssetConnection.FindConnection(userID, id)
			if err != nil {
				return err
			}
			if input.Version != c.Version {
				return asset_domain.ErrConflict
			}
			// 已有对象按完整的 ObjectKey 读取，前缀只影响新键。更换服务或桶则会改变旧键的查找位置。
			targetChanged := c.Endpoint != u.String() || c.Bucket != input.Bucket
			if targetChanged && !input.ConfirmTargetChange {
				used, err := r.AssetConnection.ConnectionUsed(userID, id)
				if err != nil {
					return err
				}
				if used {
					return asset_domain.ErrConfirmTargetChange
				}
			}
			if targetChanged || c.Region != input.Region || c.Prefix != input.Prefix || c.AddressingStyle != input.AddressingStyle {
				c.LastCheckedAt = nil
				c.LastError = ""
			}
			c.Version++
		}
		c.Name = input.Name
		c.Endpoint = u.String()
		c.PublicEndpoint = input.PublicEndpoint
		c.AddressingStyle = input.AddressingStyle
		c.Region = input.Region
		c.Bucket = input.Bucket
		c.Prefix = input.Prefix
		c.Enabled = input.Enabled
		c.UpdatedAt = time.Now().UTC()
		if input.AccessKey != "" || input.SecretKey != "" {
			if !asset_domain.ValidText(input.AccessKey, 256) || !asset_domain.ValidText(input.SecretKey, 512) {
				return asset_domain.ErrInvalid
			}
			c.CredentialCiphertext, err = s.encrypt(c, input.AccessKey, input.SecretKey)
			if err != nil {
				return err
			}
			c.LastCheckedAt = nil
			c.LastError = ""
		} else if id == 0 {
			return asset_domain.ErrInvalid
		}
		if err := r.AssetConnection.SaveConnection(&c); err != nil {
			return err
		}
		saved = repository.AssetConnectionView(c)
		return nil
	})
	return saved, err
}

// 以下入口保持 HTTP 层与持久化层隔离，事务内不变量仍由 Repository 复核。
func (s *Service) Entry(ctx context.Context, userID int64, id string) (repository.AssetEntry, error) {
	entry, err := s.repo.AssetEntry.LegacyEntry(ctx, userID, id)
	if err != nil {
		return entry, err
	}
	entries := []repository.AssetEntry{entry}
	err = s.repo.AssetEntry.AttachLocks(ctx, userID, entries)
	return entries[0], err
}

func (s *Service) Views(ctx context.Context, userID int64) ([]repository.AssetView, error) {
	return s.repo.AssetView.Views(ctx, userID)
}

func (s *Service) DeleteView(ctx context.Context, userID, id int64, version int) error {
	if version < 1 {
		return asset_domain.ErrInvalid
	}
	return s.repo.AssetView.DeleteView(ctx, userID, id, version)
}

func (s *Service) Uploads(ctx context.Context, userID int64) ([]repository.AssetUpload, error) {
	return s.repo.AssetUpload.Uploads(ctx, userID)
}

func (s *Service) LookupUpload(ctx context.Context, userID int64, key string) ([]repository.AssetUpload, error) {
	return s.repo.AssetUpload.LookupUpload(ctx, userID, key)
}

func (s *Service) ControlUpload(ctx context.Context, userID, id int64, status string, version int) (repository.AssetUpload, error) {
	if status != "cleaning" && (version < 1 || !repository.AssetsContains([]string{"paused", "uploading"}, status)) {
		return repository.AssetUpload{}, asset_domain.ErrInvalid
	}
	return s.repo.AssetUpload.ControlUpload(ctx, userID, id, status, version)
}

func (s *Service) CompleteUpload(ctx context.Context, userID, id int64) (repository.AssetUpload, error) {
	return s.repo.AssetUpload.CompleteRequest(ctx, userID, id)
}

func (s *Service) Operation(ctx context.Context, userID, id int64) (repository.AssetOperation, error) {
	return s.repo.AssetOperation.Operation(ctx, userID, id)
}

// TestConnection checks a saved endpoint. A bucket-only refresh cannot clear a failed write check.
func (s *Service) TestConnection(ctx context.Context, userID, id int64, bucketOnly bool) (repository.AssetConnection, error) {
	c, err := s.repo.AssetConnection.Connection(ctx, userID, id)
	if err != nil {
		return c, err
	}
	if bucketOnly && (!c.Enabled || c.LastCheckedAt == nil || c.LastError != "") {
		return repository.AssetConnectionView(c), nil
	}

	// A disconnected browser must neither cancel the result write nor count as an S3 outage.
	base := context.WithoutCancel(ctx)
	job, cancel := context.WithTimeout(base, 8*time.Second)
	defer cancel()
	client, err := s.storage(job, c)
	if err != nil {
		err = connectionCheckError("读取连接配置", err)
	} else {
		err = storageError(client.CheckBucket(job, c.Bucket))
	}
	if err == nil && !bucketOnly {
		// Only reserve a cleanup job once the bucket is reachable and a write may occur.
		probe, probeErr := s.repo.AssetBlob.ProbeBlob(job, c)
		if probeErr != nil {
			return c, probeErr
		}
		err = storageError(client.TestObject(job, c.Bucket, probe.ObjectKey))
		cleanup, stop := context.WithTimeout(base, 4*time.Second)
		cleanupErr := client.DeleteKey(cleanup, c.Bucket, probe.ObjectKey)
		stop()
		message := ""
		if cleanupErr != nil {
			message = "探测对象清理失败，将自动重试"
			if err == nil {
				err = connectionCheckError("清理探测文件", cleanupErr)
			}
		}
		finish, done := context.WithTimeout(base, 3*time.Second)
		finishErr := s.repo.AssetBlob.FinishBlob(finish, probe, message)
		done()
		if finishErr != nil {
			workerError("保存探测对象清理结果", finishErr)
			if err == nil {
				return c, finishErr
			}
		}
	}

	message := ""
	if err != nil {
		message = err.Error()
	}
	// Version matching prevents a late result overwriting a newly saved endpoint.
	save, stop := context.WithTimeout(base, 3*time.Second)
	defer stop()
	saved, saveErr := s.repo.AssetConnection.CheckedConnection(save, userID, id, c.Version, message)
	if saveErr != nil {
		return saved, saveErr
	}
	return saved, err
}

func (s *Service) Overview(ctx context.Context, userID int64) (repository.AssetOverview, error) {
	if err := s.repo.AssetView.EnsureViews(ctx, userID); err != nil {
		return repository.AssetOverview{}, err
	}
	overview, err := s.repo.AssetEntry.Overview(ctx, userID)
	if err != nil {
		return overview, err
	}
	if err = s.repo.AssetEntry.AttachLocks(ctx, userID, overview.Folders); err != nil {
		return overview, err
	}
	return overview, s.repo.AssetEntry.AttachLocks(ctx, userID, overview.Recent)
}

// Query validates paging options and attaches preview and lock state to visible entries.
func (s *Service) Query(ctx context.Context, userID int64, input asset_req.EntryPageRequest) (repository.AssetPage, error) {
	if input.Page < 0 || input.PageSize < 1 || input.PageSize > 200 || utf8.RuneCountInString(input.Search) > 200 {
		return repository.AssetPage{}, asset_domain.ErrInvalid
	}
	if !asset_domain.ValidSort(input.Sort) && input.Sort != "" {
		return repository.AssetPage{}, asset_domain.ErrInvalid
	}
	if len(input.FilterQuery) == 0 {
		input.FilterQuery = json.RawMessage(asset_domain.AlwaysRule)
	}
	result, err := s.repo.AssetEntry.Query(ctx, userID, input)
	if err == nil && !input.Trash {
		err = s.repo.AssetPreview.QueueThumbnails(ctx, userID, result.Entries, true)
	}
	if err == nil {
		err = s.repo.AssetEntry.AttachLocks(ctx, userID, result.Entries)
	}
	return result, err
}

// SaveEntry 校验名称并返回带锁状态的条目。
func (s *Service) SaveEntry(ctx context.Context, userID, id int64, input asset_req.SaveEntryRequest) (repository.AssetEntry, error) {
	if input.Name != nil && !asset_domain.ValidName(*input.Name) {
		return repository.AssetEntry{}, asset_domain.ErrInvalid
	}
	saved, err := s.repo.AssetEntry.SaveEntry(ctx, userID, id, input)
	if err != nil {
		return saved, err
	}
	entries := []repository.AssetEntry{saved}
	err = s.repo.AssetEntry.AttachLocks(ctx, userID, entries)
	return entries[0], err
}

func (s *Service) Batch(ctx context.Context, userID int64, input asset_req.BatchRequest) (repository.AssetOperation, error) {
	if len(input.Entries) == 0 || len(input.Entries) > 200 || !asset_domain.ValidText(input.RequestKey, 64) {
		return repository.AssetOperation{}, asset_domain.ErrInvalid
	}
	seen := map[int64]bool{}
	for _, entry := range input.Entries {
		id, err := asset_domain.ParseID(entry.ID)
		if err != nil || entry.Version < 1 || seen[id] {
			return repository.AssetOperation{}, asset_domain.ErrInvalid
		}
		seen[id] = true
	}
	switch input.Action {
	case "move", "copy", "trash", "restore", "delete", "star":
	default:
		return repository.AssetOperation{}, asset_domain.ErrInvalid
	}
	return s.repo.AssetEntry.Batch(ctx, userID, input)
}

// SaveView validates view metadata before the repository compiles the filter.
func (s *Service) SaveView(ctx context.Context, userID, id int64, input asset_req.SaveViewRequest) (repository.AssetView, error) {
	input.Name = strings.TrimSpace(input.Name)
	if !asset_domain.ValidText(strings.TrimSpace(input.Name), 100) || !viewIcons[input.Icon] || !asset_domain.ValidSort(input.Sort) {
		return repository.AssetView{}, asset_domain.ErrInvalid
	}
	return s.repo.AssetView.SaveView(ctx, userID, id, input)
}

var viewIcons = map[string]bool{"files": true, "clock": true, "star": true, "folder": true, "image": true, "file-text": true, "hard-drive": true, "briefcase": true, "heart": true, "code": true, "tag": true}
