package appgateway

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"fmt"
	"net"
	"sync"
	"time"
)

// Control serializes file publication and admission against the exact instance being drained.
type Control struct {
	publish  sync.Mutex
	mu       sync.Mutex
	current  *Snapshot
	activity map[string]*activity
}

type activity struct {
	active int
	last   time.Time
}

var ErrActivityPending = errors.New("gateway: instance is active or drain is unconfirmed")

// Begin reserves an instance until its full response or upgraded connection has closed.
func (c *Control) Begin(host string, dep int64, instance string) (Deployment, func()) {
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.current == nil {
		return Deployment{}, nil
	}
	d := c.current.Routes[host]
	if d.DeploymentID != dep || d.Wake || d.InstanceID == "" || instance != "" && instance != d.InstanceID {
		return Deployment{}, nil
	}
	a := c.activity[d.InstanceID]
	a.active++
	return d, func() {
		c.mu.Lock()
		a.active--
		a.last = time.Now()
		c.mu.Unlock()
	}
}

// outboundRoute authenticates the launch against the current snapshot, including candidates during startup.
func (c *Control) outboundRoute(id, password string) (Deployment, bool) {
	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(password)))
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.current != nil {
		if d, ok := c.current.outbound[id]; ok && subtle.ConstantTimeCompare([]byte(d.Access.ProxyDigest), []byte(digest)) == 1 {
			return d, true
		}
	}
	return Deployment{}, false
}

// Binding resolves an opaque ForwardAuth URL generated with the actual upstream.
func (c *Control) Binding(key string) (Deployment, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.current == nil {
		return Deployment{}, false
	}
	d, ok := c.current.Bindings[key]
	return d, ok
}

// Drained reports whether a withdrawn instance has finished outstanding requests.
func (c *Control) Drained(d Deployment) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	a := c.activity[d.InstanceID]
	return a != nil && a.active == 0
}

// Idle requires continuous inactivity since the last completed request or process recovery.
func (c *Control) Idle(d Deployment) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	a := c.activity[d.InstanceID]
	return d.IdleTimeout > 0 && d.Serving && a != nil && a.active == 0 && time.Since(a.last) >= d.IdleTimeout
}

// Apply updates admission before the file swap. Publication is serialized by the owner.
// An old router cannot use its binding after the corresponding instance is withdrawn.
func (c *Control) Apply(ctx context.Context, control, dir string, plan, previous []Deployment, probe func(context.Context, *Snapshot, []Deployment) error) (*Snapshot, error) {
	c.publish.Lock()
	defer c.publish.Unlock()
	next, err := Build(control, plan)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	if c.activity == nil {
		c.activity = map[string]*activity{}
	}
	for _, d := range plan {
		if d.Wake && d.InstanceID != "" {
			a := c.activity[d.InstanceID]
			if a == nil || a.active != 0 || time.Since(a.last) < d.IdleTimeout {
				c.mu.Unlock()
				return nil, ErrActivityPending
			}
		}
		if d.InstanceID != "" && c.activity[d.InstanceID] == nil {
			c.activity[d.InstanceID] = &activity{last: time.Now()}
		}
	}
	old := c.current
	c.current = next
	c.mu.Unlock()
	if err = next.Write(dir); err == nil {
		err = probe(ctx, next, plan)
	}
	if err != nil {
		c.mu.Lock()
		c.current = old
		c.mu.Unlock()
		if old == nil {
			return nil, err
		}
		restore, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		recovery := old.Write(dir)
		if recovery == nil {
			recovery = probe(restore, old, previous)
		}
		if recovery != nil {
			return nil, errors.Join(err, recovery)
		}
		return old, err
	}
	keep := map[string]bool{}
	for _, d := range plan {
		keep[d.InstanceID] = true
	}
	c.mu.Lock()
	for id, a := range c.activity {
		if !keep[id] && a.active == 0 {
			delete(c.activity, id)
		}
	}
	c.mu.Unlock()
	return next, nil
}

// Refresh restores the committed file after a watcher failure without racing a newer publication.
func (c *Control) Refresh(ctx context.Context, dir, listener string) error {
	if !c.publish.TryLock() {
		return nil
	}
	defer c.publish.Unlock()
	s := c.current
	if s == nil {
		return nil
	}
	if err := s.Verify(ctx, listener); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.Join(err, s.Write(dir))
	}
	return nil
}
