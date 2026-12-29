package assets

import (
	"context"

	asset_domain "github.com/devin/oh-my-workbench-assets/api/internal/domain/assets"
	asset_req "github.com/devin/oh-my-workbench-assets/api/internal/domain/req/assets"
	"github.com/devin/oh-my-workbench-assets/api/internal/repository"
)

// Lock revokes the session's lease immediately.
func (s *Service) Lock(ctx context.Context, userID int64, session string) error {
	return s.repo.AssetAccess.Lock(ctx, userID, session)
}

// content 读取内容定位并统一执行锁检查：原件、预览、下载和签名链接在租约有效时放行；
// 缩略图传空 session，加锁后始终不可见。
func (s *Service) content(ctx context.Context, userID, id int64, session string) (repository.AssetEntry, repository.AssetBlob, repository.AssetConnection, error) {
	e, b, c, err := s.repo.AssetEntry.Content(ctx, userID, id)
	if err != nil {
		return e, b, c, err
	}
	locked, err := s.repo.AssetEntry.Locked(ctx, userID, e, c)
	if err != nil || !locked {
		return e, b, c, err
	}
	unlocked, err := s.repo.AssetAccess.Unlocked(ctx, userID, session)
	if err == nil && !unlocked {
		err = asset_domain.ErrLocked
	}
	return e, b, c, err
}

// requireLease 解除锁定会恢复缩略图与免验证读取，须当前会话已通过验证；加锁只增加保护，直接放行。
func (s *Service) requireLease(ctx context.Context, userID int64, session string, input asset_req.LockRequest) error {
	if input.Locked {
		return nil
	}
	unlocked, err := s.repo.AssetAccess.Unlocked(ctx, userID, session)
	if err == nil && !unlocked {
		err = asset_domain.ErrLocked
	}
	return err
}

// LockEntry switches the lock of a folder or file; its subtree inherits the result.
func (s *Service) LockEntry(ctx context.Context, userID, id int64, session string, input asset_req.LockRequest) (repository.AssetEntry, error) {
	if err := s.requireLease(ctx, userID, session, input); err != nil {
		return repository.AssetEntry{}, err
	}
	return s.repo.AssetEntry.LockEntry(ctx, userID, id, input.Version, input.Locked)
}

// LockConnection switches the lock of a storage connection; every entry in it inherits the result.
func (s *Service) LockConnection(ctx context.Context, userID, id int64, session string, input asset_req.LockRequest) (repository.AssetConnection, error) {
	if err := s.requireLease(ctx, userID, session, input); err != nil {
		return repository.AssetConnection{}, err
	}
	return s.repo.AssetConnection.LockConnection(ctx, userID, id, input.Version, input.Locked)
}
