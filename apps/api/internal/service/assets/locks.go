package assets

import (
	"context"
	"net/http"
	"time"

	asset_domain "github.com/devin/oh-my-workbench/api/internal/domain/assets"
	asset_req "github.com/devin/oh-my-workbench/api/internal/domain/req/assets"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

// PasswordVerifier re-checks the login password with the account's rate limit.
type PasswordVerifier interface {
	VerifyPassword(ctx context.Context, id int64, password string) error
}

// PasskeyVerifier verifies the platform passkey the user already bound for notes, without granting a notes lease.
type PasskeyVerifier interface {
	PasskeyStatus(ctx context.Context, user int64, origin string) (bool, error)
	BeginPasskey(ctx context.Context, user int64, session, origin, kind, password string) (any, error)
	VerifyPasskeyLogin(ctx context.Context, user int64, session, origin string, request *http.Request) error
}

// SetVerifiers injects the account password check and the shared passkey check used to unlock assets.
func (s *Service) SetVerifiers(passwords PasswordVerifier, passkeys PasskeyVerifier) {
	s.passwords = passwords
	s.passkeys = passkeys
}

// grant 在验证通过后为当前登录会话签发 5 分钟租约。
func (s *Service) grant(ctx context.Context, userID int64, session string) (time.Time, error) {
	if err := s.repo.AssetAccess.Unlock(ctx, userID, session); err != nil {
		return time.Time{}, err
	}
	return time.Now().UTC().Add(repository.AssetUnlockLifetime), nil
}

// Unlock verifies the login password and lets the session read locked assets for 5 minutes.
func (s *Service) Unlock(ctx context.Context, userID int64, session, password string) (time.Time, error) {
	if err := s.passwords.VerifyPassword(ctx, userID, password); err != nil {
		return time.Time{}, err
	}
	return s.grant(ctx, userID, session)
}

// PasskeyStatus reports whether a passkey is bound for this origin.
func (s *Service) PasskeyStatus(ctx context.Context, userID int64, origin string) (bool, error) {
	return s.passkeys.PasskeyStatus(ctx, userID, origin)
}

// BeginPasskeyUnlock starts a login challenge bound to this session and origin.
func (s *Service) BeginPasskeyUnlock(ctx context.Context, userID int64, session, origin string) (any, error) {
	return s.passkeys.BeginPasskey(ctx, userID, session, origin, "login", "")
}

// FinishPasskeyUnlock verifies the challenge and grants the same lease as a password unlock.
func (s *Service) FinishPasskeyUnlock(ctx context.Context, userID int64, session, origin string, request *http.Request) (time.Time, error) {
	if err := s.passkeys.VerifyPasskeyLogin(ctx, userID, session, origin, request); err != nil {
		return time.Time{}, err
	}
	return s.grant(ctx, userID, session)
}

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
