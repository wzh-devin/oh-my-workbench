package repository

import (
	"context"
	"strconv"
	"time"

	asset_domain "github.com/devin/oh-my-workbench/api/internal/domain/assets"
)

// AssetUnlockLifetime 与笔记解锁一致，验证后 5 分钟内可读取加锁资产。
const AssetUnlockLifetime = 5 * time.Minute

// 资产内容也会由 <img>/<video> 直接请求，无法携带自定义头，所以租约绑定登录会话而不是标签页上下文。
func assetsUnlockKey(user int64, session string) string {
	return "assets:unlock:" + strconv.FormatInt(user, 10) + ":" + session
}

// Unlocked reports whether the login session holds a valid lease for locked assets.
func (r *AssetAccessRepository) Unlocked(ctx context.Context, user int64, session string) (bool, error) {
	if session == "" {
		return false, nil
	}
	n, err := r.rdb.Exists(ctx, assetsUnlockKey(user, session)).Result()
	return n == 1, err
}

// Unlock grants the login session a lease after password or passkey verification.
func (r *AssetAccessRepository) Unlock(ctx context.Context, user int64, session string) error {
	if session == "" {
		return asset_domain.ErrInvalid
	}
	return r.rdb.Set(ctx, assetsUnlockKey(user, session), "1", AssetUnlockLifetime).Err()
}

// Lock revokes the lease immediately, e.g. when the user leaves the assets page.
func (r *AssetAccessRepository) Lock(ctx context.Context, user int64, session string) error {
	return r.rdb.Del(ctx, assetsUnlockKey(user, session)).Err()
}

type AssetAccessRepository struct{ *Store }
