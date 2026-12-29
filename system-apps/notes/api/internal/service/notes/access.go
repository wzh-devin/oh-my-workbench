package notes

import (
	"strings"
	"sync"
	"time"

	domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
	"github.com/devin/oh-my-workbench/packages/verification/go"
)

const unlockLifetime = 5 * time.Minute

type grant struct {
	expires time.Time
	note    int64
}

// accessState is process-local so backups and deployments never transfer active browser privileges.
type accessState struct {
	mu         sync.Mutex
	entries    map[string]grant
	challenges verification.Challenges
}

// Challenge scopes the signed browser session to one editor.
func (s *Service) Challenge(who *verification.Identity, session string) (verification.Target, error) {
	target, err := s.grants.challenges.Issue(who, session)
	if err == verification.ErrRateLimited {
		return verification.Target{}, domain.ErrRateLimited
	}
	if err != nil {
		return verification.Target{}, domain.ErrInvalid
	}
	return target, nil
}

// Unlock spends a proof and grants access without allowing Lock to interleave.
func (s *Service) Unlock(who *verification.Identity, session, proof string) (time.Time, error) {
	a := &s.grants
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
	until := now.Add(unlockLifetime)
	a.entries[session] = grant{expires: until}
	return until, nil
}

// active never grants non-browser callers a lease.
func (a *accessState) active(session string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return session != "" && time.Now().Before(a.entries[session].expires)
}

// allowMedia binds browser-native image requests to the protected note this editor opened.
func (a *accessState) allowMedia(session string, id int64) (time.Time, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	e := a.entries[session]
	if !time.Now().Before(e.expires) {
		return time.Time{}, domain.ErrLocked
	}
	e.note = id
	a.entries[session] = e
	return e.expires, nil
}

// mediaAllowed checks the login and the exact parent without placing editor secrets in URLs.
func (a *accessState) mediaAllowed(sid string, id int64) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	for key, e := range a.entries {
		if e.note == id && strings.HasPrefix(key, sid+":") && time.Now().Before(e.expires) {
			return true
		}
	}
	return false
}
