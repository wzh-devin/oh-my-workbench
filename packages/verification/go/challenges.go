package verification

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"sync"
	"time"
)

const (
	challengeLifetime = 2 * time.Minute
	attemptsPerMinute = 20
)

var (
	ErrRateLimited = errors.New("verification rate limit exceeded")
	ErrProof       = errors.New("invalid or expired verification proof")
)

// Target contains the signed workbench origin and the fragment parameters for the popup.
type Target struct {
	Workbench string `json:"workbench"`
	Session   string `json:"session"`
	Challenge string `json:"challenge"`
}

type pending struct {
	nonce, subject, session string
	expires                 time.Time
}

// Challenges is a process-local store. Its zero value is ready for use by one installation.
type Challenges struct {
	mu       sync.Mutex
	entries  map[string]pending
	window   time.Time
	attempts int
}

// Issue replaces any earlier challenge for this application-defined operation scope.
func (c *Challenges) Issue(who *Identity, scope string) (Target, error) {
	if who == nil || who.verifier == nil || scope == "" {
		return Target{}, ErrPurpose
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	if !now.Before(c.window) {
		c.window = now.Add(time.Minute)
		c.attempts = 0
		for key, entry := range c.entries {
			if !now.Before(entry.expires) {
				delete(c.entries, key)
			}
		}
	}
	if c.attempts >= attemptsPerMinute {
		return Target{}, ErrRateLimited
	}
	c.attempts++
	var random [32]byte
	rand.Read(random[:])
	nonce := hex.EncodeToString(random[:])
	if c.entries == nil {
		c.entries = make(map[string]pending)
	}
	c.entries[scope] = pending{nonce: nonce, subject: who.Subject, session: who.Session, expires: now.Add(challengeLifetime)}
	return Target{Workbench: who.Workbench, Session: who.Session, Challenge: nonce}, nil
}

// Consume checks the proof against the current browser and atomically spends the matching challenge.
// Hold the application's grant lock across Consume and grant creation if explicit revocation can race them.
func (c *Challenges) Consume(who *Identity, scope, raw string) error {
	if who == nil || who.verifier == nil || len(raw) > 4096 {
		return ErrProof
	}
	proof, err := who.verifier.parse(raw)
	if err != nil || proof.Via != proofVia || proof.Subject != who.Subject || proof.Session != who.Session {
		return ErrProof
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.entries[scope]
	if !ok || entry.nonce != proof.ID || entry.subject != who.Subject || entry.session != who.Session || !time.Now().Before(entry.expires) {
		return ErrProof
	}
	delete(c.entries, scope)
	return nil
}

// Cancel invalidates an outstanding challenge when its scope is locked.
func (c *Challenges) Cancel(scope string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.entries, scope)
}
