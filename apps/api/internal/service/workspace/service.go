package workspace

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/platform/sandbox"
	workbench_storage "github.com/devin/oh-my-workbench/api/internal/platform/workbench-storage"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

const (
	KindCloud = "cloud"
	KindLocal = "local"

	StatusReady    = "ready"
	StatusDeleting = "deleting"
)

var (
	ErrInvalidName          = errors.New("workspace name is required")
	ErrStorageNotSet        = errors.New("workspace storage client is not configured")
	ErrVersionConflict      = errors.New("workspace version conflict")
	ErrWorkspaceNotFound    = errors.New("workspace not found")
	ErrWorkspaceNotArchived = errors.New("workspace must be archived before permanent deletion")
)

// StorageClient 定义工作区文件面所需的最小能力集合，便于业务编排与测试解耦。
type StorageClient interface {
	InitWorkspace(ctx context.Context, rootKey string) error
	DeleteWorkspace(ctx context.Context, rootKey string) error
	ListTree(ctx context.Context, rootKey, relPath string) ([]workbench_storage.FileEntry, error)
	ReadFile(ctx context.Context, rootKey, relPath string) (string, error)
	ReadFileBytes(ctx context.Context, rootKey, relPath string) ([]byte, string, error)
	WriteFile(ctx context.Context, rootKey, relPath, content string) error
	WriteFileBytes(ctx context.Context, rootKey, relPath string, data []byte) error
}

// Options 定义工作区服务的外部依赖；Go API 不挂载本地卷，文件面全部走 Storage。
type Options struct {
	DeployerSocket string
	Store          *repository.Store
	Storage        StorageClient
	Sandbox        sandbox.Provider // 可选；配置后删除工作区时会自动销毁对应活跃沙箱
}

// Service 编排工作区数据库元数据、独立文件面存储与沙箱释放。
type Service struct {
	socket  string
	store   *repository.Store
	storage StorageClient
	sandbox sandbox.Provider
}

func New(opts Options) *Service {
	return &Service{socket: opts.DeployerSocket,
		store:   opts.Store,
		storage: opts.Storage,
		sandbox: opts.Sandbox,
	}
}

// List 返回活跃（未归档）工作区元数据列表（不触碰存储面与沙箱）。
func (s *Service) List(ctx context.Context) ([]repository.AgentWorkspace, error) {
	return s.store.AgentWorkspace.ListByArchived(ctx, false)
}

// ListByArchived 按归档状态返回工作区元数据列表（不触碰存储面与沙箱）。
func (s *Service) ListByArchived(ctx context.Context, archived bool) ([]repository.AgentWorkspace, error) {
	return s.store.AgentWorkspace.ListByArchived(ctx, archived)
}

// Get 按 ID 查询单个工作区元数据。
func (s *Service) Get(ctx context.Context, id int64) (repository.AgentWorkspace, error) {
	return s.store.AgentWorkspace.Get(ctx, id)
}

// SetDefault designates one active workspace without creating or moving any sessions.
func (s *Service) SetDefault(ctx context.Context, id int64, version int) error {
	return s.store.AgentWorkspace.Write(ctx, func(tx *repository.Store) error {
		ok, err := tx.AgentWorkspace.SetDefault(ctx, id, version)
		if err != nil {
			return err
		}
		if !ok {
			return ErrVersionConflict
		}
		return nil
	})
}

// Create 先通知 workspace-storage 初始化目录，再落库；落库失败时自动回滚清理远端目录。
func (s *Service) Create(ctx context.Context, name string) (repository.AgentWorkspace, error) {
	return s.CreateWithFiles(ctx, name, nil, func(record repository.AgentWorkspace) error {
		return s.store.AgentWorkspace.Create(ctx, record)
	})
}

// CreateWithFiles provisions an unpublished workspace, then commits its metadata and any owner together.
func (s *Service) CreateWithFiles(ctx context.Context, name string, files map[string]string, persist func(repository.AgentWorkspace) error) (repository.AgentWorkspace, error) {
	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" || len([]rune(trimmedName)) > 100 {
		return repository.AgentWorkspace{}, ErrInvalidName
	}
	if s.storage == nil {
		return repository.AgentWorkspace{}, ErrStorageNotSet
	}

	id := idgen.Next()
	rootKey := fmt.Sprintf("ws_%d", id)
	if err := s.storage.InitWorkspace(ctx, rootKey); err != nil {
		return repository.AgentWorkspace{}, fmt.Errorf("init workspace storage: %w", err)
	}

	now := time.Now().UTC()
	record := repository.AgentWorkspace{
		ID:        id,
		Name:      trimmedName,
		Kind:      KindCloud,
		RootKey:   rootKey,
		Status:    StatusReady,
		Version:   1,
		Config:    json.RawMessage(`{"schemaVersion":1}`),
		CreatedAt: now,
		UpdatedAt: now,
	}

	var err error
	for file, content := range files {
		if err = s.storage.WriteFile(ctx, rootKey, file, content); err != nil {
			break
		}
	}
	if err == nil {
		err = persist(record)
	}
	if err != nil {
		// 数据库写入失败，回滚删除刚刚初始化的远端工作区目录
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if delErr := s.storage.DeleteWorkspace(cleanupCtx, rootKey); delErr != nil {
			slog.Warn("failed to rollback workspace storage dir", "root_key", rootKey, "error", delErr)
		}
		return repository.AgentWorkspace{}, err
	}
	return record, nil
}

// Rename 基于乐观锁版本号重命名工作区，保留原 ID 与 RootKey。
func (s *Service) Rename(ctx context.Context, id int64, name string, expectedVersion int) (repository.AgentWorkspace, error) {
	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" || len([]rune(trimmedName)) > 100 {
		return repository.AgentWorkspace{}, ErrInvalidName
	}

	record, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return repository.AgentWorkspace{}, err
	}
	record.Name = trimmedName
	record.UpdatedAt = time.Now().UTC()

	ok, err := s.store.AgentWorkspace.Update(ctx, record, expectedVersion)
	if err != nil {
		return repository.AgentWorkspace{}, err
	}
	if !ok {
		return repository.AgentWorkspace{}, ErrVersionConflict
	}
	record.Version = expectedVersion + 1
	return record, nil
}

// Archive 将工作区移入归档桶，释放可能活跃的沙箱容器，但保留工作区文件与目录。
func (s *Service) Archive(ctx context.Context, id int64, expectedVersion int) (repository.AgentWorkspace, error) {
	record, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return repository.AgentWorkspace{}, err
	}
	if record.Version != expectedVersion {
		return repository.AgentWorkspace{}, ErrVersionConflict
	}
	if record.ArchivedAt != nil {
		return record, nil
	}

	now := time.Now().UTC()
	ok, err := s.store.AgentWorkspace.SetArchived(ctx, id, expectedVersion, &now, now)
	if err != nil {
		return repository.AgentWorkspace{}, err
	}
	if !ok {
		return repository.AgentWorkspace{}, ErrVersionConflict
	}
	// A stale archive must never stop the live services of a workspace that stayed active.
	if s.sandbox != nil {
		releaseCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		if relErr := s.sandbox.Release(releaseCtx, strconv.FormatInt(id, 10)); relErr != nil {
			slog.Warn("failed to release sandbox when archiving workspace", "workspace_id", id, "error", relErr)
		}
	}
	record.ArchivedAt = &now
	record.UpdatedAt = now
	record.Version = expectedVersion + 1
	return record, nil
}

// Restore 将归档桶中的工作区恢复为活跃状态，保留原目录文件与关联会话。
func (s *Service) Restore(ctx context.Context, id int64, expectedVersion int) (repository.AgentWorkspace, error) {
	record, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return repository.AgentWorkspace{}, err
	}
	if record.Version != expectedVersion {
		return repository.AgentWorkspace{}, ErrVersionConflict
	}
	if record.ArchivedAt == nil {
		return record, nil
	}

	now := time.Now().UTC()
	ok, err := s.store.AgentWorkspace.SetArchived(ctx, id, expectedVersion, nil, now)
	if err != nil {
		return repository.AgentWorkspace{}, err
	}
	if !ok {
		return repository.AgentWorkspace{}, ErrVersionConflict
	}
	record.ArchivedAt = nil
	record.UpdatedAt = now
	record.Version = expectedVersion + 1
	return record, nil
}

// Delete permanently removes an archived workspace, its sandbox homes and project files.
func (s *Service) Delete(ctx context.Context, id int64, expectedVersion int) error {
	if s.storage == nil {
		return ErrStorageNotSet
	}

	record, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return err
	}
	if record.ArchivedAt == nil {
		return ErrWorkspaceNotArchived
	}
	if record.Version != expectedVersion {
		return ErrVersionConflict
	}

	// 先销毁可能运行中的临时沙箱，避免容器持有目录句柄期间删除文件
	if s.sandbox != nil {
		wsKey := strconv.FormatInt(id, 10)
		if relErr := s.sandbox.Release(ctx, wsKey); relErr != nil {
			slog.Warn("failed to release sandbox before deleting workspace", "workspace_id", id, "error", relErr)
		}
	}

	if err := s.store.AgentWorkspace.Write(ctx, func(tx *repository.Store) error {
		ok, delErr := tx.AgentWorkspace.Delete(ctx, id, expectedVersion)
		if delErr != nil {
			return delErr
		}
		if !ok {
			return ErrVersionConflict
		}
		return tx.AgentSession.ClearWorkspace(ctx, id)
	}); err != nil {
		return err
	}

	// Only a successful version-checked delete authorizes permanent removal of persisted homes.
	var packageErr error
	if s.sandbox != nil {
		_, packageErr = protocol.NewClient[protocol.PackageSpec](s.socket, protocol.Workspace).Do(ctx, protocol.Command[protocol.PackageSpec]{Operation: protocol.PurgePackages, Ref: protocol.Ref{WorkspaceID: strconv.FormatInt(id, 10), RootKey: record.RootKey, Launch: "delete"}})
	}
	if err := s.storage.DeleteWorkspace(ctx, record.RootKey); err != nil {
		slog.Warn("failed to delete workspace storage dir after db delete", "workspace_id", id, "root_key", record.RootKey, "error", err)
		return errors.Join(err, packageErr)
	}
	return packageErr
}

// ListTree 查询指定工作区相对路径下的目录树（全程不启动沙箱）。
func (s *Service) ListTree(ctx context.Context, id int64, relPath string) ([]workbench_storage.FileEntry, error) {
	if s.storage == nil {
		return nil, ErrStorageNotSet
	}
	record, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	items, err := s.storage.ListTree(ctx, record.RootKey, relPath)
	// 若数据库已存在工作区但物理根目录尚未初始化（如切换存储根目录），列根目录时自动补建一次。
	trimmed := strings.TrimSpace(relPath)
	if errors.Is(err, workbench_storage.ErrNotFound) && (trimmed == "" || trimmed == ".") {
		if initErr := s.storage.InitWorkspace(ctx, record.RootKey); initErr == nil {
			return s.storage.ListTree(ctx, record.RootKey, relPath)
		}
	}
	return items, err
}

// ReadFile 读取指定工作区内的文本文件（全程不启动沙箱）。
func (s *Service) ReadFile(ctx context.Context, id int64, relPath string) (string, error) {
	if s.storage == nil {
		return "", ErrStorageNotSet
	}
	record, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return "", err
	}
	return s.storage.ReadFile(ctx, record.RootKey, relPath)
}

// ReadFileBytes 读取指定工作区内的二进制文件（供图片缩略图与预览回显，不启动沙箱）。
func (s *Service) ReadFileBytes(ctx context.Context, id int64, relPath string) ([]byte, string, error) {
	if s.storage == nil {
		return nil, "", ErrStorageNotSet
	}
	record, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return nil, "", err
	}
	return s.storage.ReadFileBytes(ctx, record.RootKey, relPath)
}

// WriteFile 原子写入指定工作区内的文本文件（全程不启动沙箱）。
func (s *Service) WriteFile(ctx context.Context, id int64, relPath, content string) error {
	if s.storage == nil {
		return ErrStorageNotSet
	}
	record, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return err
	}
	err = s.storage.WriteFile(ctx, record.RootKey, relPath, content)
	if errors.Is(err, workbench_storage.ErrNotFound) {
		if initErr := s.storage.InitWorkspace(ctx, record.RootKey); initErr == nil {
			return s.storage.WriteFile(ctx, record.RootKey, relPath, content)
		}
	}
	return err
}

// WriteFileBytes 原子写入指定工作区内的二进制文件（图片、Office、PDF 等，不启动沙箱）。
func (s *Service) WriteFileBytes(ctx context.Context, id int64, relPath string, data []byte) error {
	if s.storage == nil {
		return ErrStorageNotSet
	}
	record, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return err
	}
	err = s.storage.WriteFileBytes(ctx, record.RootKey, relPath, data)
	if errors.Is(err, workbench_storage.ErrNotFound) {
		if initErr := s.storage.InitWorkspace(ctx, record.RootKey); initErr == nil {
			return s.storage.WriteFileBytes(ctx, record.RootKey, relPath, data)
		}
	}
	return err
}

// EnvironmentSettings keeps non-secret launch preferences separate from runtime credentials.
type EnvironmentSettings struct {
	Profiles    []repository.SandboxProfile `json:"profiles"`
	Version     int                         `json:"version"`
	Environment protocol.Environment        `json:"environment"`
	sandbox.ImageCatalog
	Active string `json:"active,omitempty"`
}

var ErrExecutorDisabled = errors.New("当前节点未启用工作区沙箱")

// Environment returns the latest workspace settings without starting any process.
func (s *Service) Environment(ctx context.Context, id int64) (EnvironmentSettings, error) {
	var result EnvironmentSettings
	if s.sandbox == nil {
		return result, ErrExecutorDisabled
	}
	ws, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return result, err
	}
	if ws.ArchivedAt != nil {
		return result, ErrWorkspaceNotFound
	}
	result.Version = ws.Version
	result.Environment, err = sandbox.WorkspaceEnvironment(ws.Config)
	if err != nil {
		return result, err
	}
	if active, ok := s.sandbox.Active(strconv.FormatInt(id, 10)); ok {
		result.Active = active.ContainerID
	}
	result.Profiles, err = s.store.SandboxProfile.List(ctx, true)
	if err != nil {
		return result, err
	}
	result.ImageCatalog, err = s.sandbox.Images(ctx)
	return result, err
}

// SaveEnvironment commits preferences with optimistic concurrency before any requested instance shutdown.
func (s *Service) SaveEnvironment(ctx context.Context, id int64, version int, env protocol.Environment, stop string) error {
	if s.sandbox == nil {
		return ErrExecutorDisabled
	}
	if err := env.Validate(); err != nil {
		return err
	}
	if env.Image != "" {
		catalog, err := s.sandbox.Images(ctx)
		if err != nil {
			return err
		}
		if !slices.Contains(catalog.Images, env.Image) {
			return protocol.ErrEnvironment
		}
	}
	ws, err := s.store.AgentWorkspace.Get(ctx, id)
	if err != nil {
		return err
	}
	if ws.ArchivedAt != nil {
		return ErrWorkspaceNotFound
	}
	fields := map[string]json.RawMessage{}
	if err := json.Unmarshal(ws.Config, &fields); err != nil {
		return err
	}
	if fields == nil {
		return errors.New("invalid workspace configuration")
	}
	fields["environment"], err = json.Marshal(env)
	if err != nil {
		return err
	}
	ws.Config, err = json.Marshal(fields)
	if err != nil {
		return err
	}
	ws.UpdatedAt = time.Now().UTC()
	ok, err := s.store.AgentWorkspace.Update(ctx, ws, version)
	if err != nil {
		return err
	}
	if !ok {
		return ErrVersionConflict
	}
	if stop != "" {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
		defer cancel()
		if err := s.sandbox.ReleaseInstance(cleanup, strconv.FormatInt(id, 10), stop); err != nil {
			slog.Error("workspace environment saved but instance retirement failed", "workspace", id, "error", err)
			return ErrStopFailed
		}
	}
	return nil
}

var ErrStopFailed = errors.New("配置已保存，原实例未能停止。请重新加载并检查实例状态")
