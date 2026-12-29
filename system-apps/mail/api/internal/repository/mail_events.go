package repository

import (
	"context"
	"sync"
	"time"
)

// One application process serves a single workspace. Subscribers only receive invalidation hints.
type MailEventsRepository struct {
	mu          sync.Mutex
	subscribers map[chan *MailEvent]bool
	window      time.Time
	attempts    int
}
type MailEvent struct{}

// Changed coalesces bursts without blocking the IMAP listener on a slow browser.
func (r *MailEventsRepository) Changed(_ context.Context, _ int64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for ch := range r.subscribers {
		select {
		case ch <- &MailEvent{}:
		default:
		}
	}
}

// Subscribe registers a browser until its SSE handler returns.
func (r *MailEventsRepository) Subscribe(_ context.Context, _ int64) (<-chan *MailEvent, func() error, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.subscribers == nil {
		r.subscribers = make(map[chan *MailEvent]bool)
	}
	ch := make(chan *MailEvent, 1)
	r.subscribers[ch] = true
	return ch, func() error { r.mu.Lock(); defer r.mu.Unlock(); delete(r.subscribers, ch); return nil }, nil
}

// AllowConnection limits credential checks within one minute.
func (r *MailEventsRepository) AllowConnection(_ context.Context, _ int64) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if time.Now().After(r.window) {
		r.window = time.Now().Add(time.Minute)
		r.attempts = 0
	}
	r.attempts++
	return r.attempts <= 10, nil
}
