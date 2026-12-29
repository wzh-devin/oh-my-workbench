package repository

import (
	"context"
	"sync"
	"time"

	domain "github.com/devin/oh-my-workbench-assets/api/internal/domain/assets"
	"github.com/devin/oh-my-workbench/packages/verification/go"
)

const unlockLifetime = 5 * time.Minute

type grant struct {
	expires time.Time
}

// AssetAccessRepository is process-local so backups and deployments never transfer active browser privileges.
type AssetAccessRepository struct {
	mu         sync.Mutex
	entries    map[string]grant
	challenges verification.Challenges
}

// Challenge requests a proof for the signed browser session.
func (a *AssetAccessRepository) Challenge(who *verification.Identity) (verification.Target, error) {
	target, err := a.challenges.Issue(who, who.Session)
	if err != nil {
		return verification.Target{}, domain.ErrInvalid
	}
	return target, nil
}

// Unlock spends a proof and grants access without allowing Lock to interleave.
func (a *AssetAccessRepository) Unlock(who *verification.Identity, proof string) (time.Time, error) {
	session := who.Session
	a.mu.Lock()
	defer a.mu.Unlock()
	if err := a.challenges.Consume(who, session, proof); err != nil {
		return time.Time{}, domain.ErrLocked
	}
	now := time.Now().UTC()
	for id, entry := range a.entries {
		if !now.Before(entry.expires) {
			delete(a.entries, id)
		}
	}
	if a.entries == nil {
		a.entries = make(map[string]grant)
	}
	until := now.Add(unlockLifetime)
	a.entries[session] = grant{expires: until}
	return until, nil
}

// Unlocked excludes background callers, which never have a browser session.
func (a *AssetAccessRepository) Unlocked(_ context.Context, _ int64, session string) (bool, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return session != "" && time.Now().Before(a.entries[session].expires), nil
}

// Lock cancels both an outstanding challenge and any existing grant.
func (a *AssetAccessRepository) Lock(_ context.Context, _ int64, session string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.entries, session)
	a.challenges.Cancel(session)
	return nil
}
