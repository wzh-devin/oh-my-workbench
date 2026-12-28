package repository

import (
	"context"
	"errors"

	"github.com/redis/go-redis/v9"
	"gorm.io/gorm"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
)

// SaveAuthorization stores a short-lived browser-bound OAuth request without provider tokens.
func (r *AuthSessionRepository) SaveAuthorization(ctx context.Context, ip, key string, data []byte) error {
	// Limit outstanding state created by the unauthenticated login endpoint.
	count, err := authRecordFailure.Run(ctx, r.rdb, []string{"auth:sso-attempts:" + ip}).Int()
	if err != nil {
		return err
	}
	if count > 30 {
		return auth_domain.ErrRateLimited
	}
	return r.rdb.Set(ctx, "auth:sso:"+key, data, auth_domain.AuthorizationDuration).Err()
}

// TakeAuthorization atomically consumes state before any provider request.
func (r *AuthSessionRepository) TakeAuthorization(ctx context.Context, key string) ([]byte, error) {
	data, err := r.rdb.GetDel(ctx, "auth:sso:"+key).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, auth_domain.ErrSSOExpired
	}
	return data, err
}

type Identity struct {
	Provider string
	Label    string
}

// Identities returns only the account labels needed by security settings.
func (r *UserRepository) Identities(ctx context.Context, id int64) ([]Identity, error) {
	var identities []Identity
	err := r.db.WithContext(ctx).Table("omw_user_identity").Select("provider, label").Where("user_id = ?", id).Find(&identities).Error
	return identities, err
}

// BindIdentity never replaces a previously authorized sign-in method.
func (r *UserRepository) BindIdentity(ctx context.Context, id int64, provider, subject, label string) error {
	result := r.db.WithContext(ctx).Exec(`INSERT INTO omw_user_identity (user_id,provider,subject,label) VALUES (?,?,?,?) ON CONFLICT DO NOTHING`, id, provider, subject, label)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return auth_domain.ErrIdentityConflict
	}
	return nil
}

// UnbindIdentity removes only this user's login for the selected provider.
func (r *UserRepository) UnbindIdentity(ctx context.Context, id int64, provider string) error {
	return r.db.WithContext(ctx).Exec("DELETE FROM omw_user_identity WHERE user_id = ? AND provider = ?", id, provider).Error
}

// ByIdentity matches the provider's immutable identifier, never a mutable email or login.
func (r *UserRepository) ByIdentity(ctx context.Context, provider, subject string) (User, error) {
	var user User
	err := r.db.WithContext(ctx).Joins("JOIN omw_user_identity i ON i.user_id = omw_user.id").Where("i.provider = ? AND i.subject = ? AND omw_user.status = ?", provider, subject, auth_domain.UserStatusActive).Take(&user).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return User{}, auth_domain.ErrSSOUnlinked
	}
	return user, err
}
