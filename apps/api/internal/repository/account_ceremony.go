package repository

import (
	"context"
	"errors"
	"time"

	redis "github.com/redis/go-redis/v9"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
)

// PutCeremony keeps a challenge for two minutes.
func (r *AccountCeremonyRepository) PutCeremony(ctx context.Context, key string, value []byte) error {
	return r.rdb.Set(ctx, "account:webauthn:"+key, value, 2*time.Minute).Err()
}

// TakeCeremony atomically consumes a challenge.
func (r *AccountCeremonyRepository) TakeCeremony(ctx context.Context, key string) ([]byte, error) {
	value, err := r.rdb.GetDel(ctx, "account:webauthn:"+key).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, auth_domain.ErrPasskeyExpired
	}
	if err != nil {
		return nil, err
	}
	return value, nil
}

// ReserveCeremony limits challenge creation.
func (r *AccountCeremonyRepository) ReserveCeremony(ctx context.Context, key string) error {
	// INCR plus expiration atomically, including the first attempt.
	n, err := r.rdb.Eval(ctx, `local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],60) end;return n`, []string{"account:webauthn-limit:" + key}).Int()
	if err != nil {
		return err
	}
	if n > 20 {
		return auth_domain.ErrRateLimited
	}
	return nil
}

type AccountCeremonyRepository struct{ *Store }
