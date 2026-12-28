package workbench

import (
	"context"
	"sync"
)

// Sources holds the authorized JSON projections for a dashboard query.
type Sources struct {
	Records, Notices []byte
	Activity         []byte
}

// Activation binds all calls to one enabled interval, including time spent awaiting approval.
type Activation struct {
	ctx    context.Context
	cancel context.CancelFunc
	calls  sync.RWMutex
}

// NewActivation creates a fresh admission boundary on every enable.
func NewActivation(parent context.Context) *Activation {
	ctx, cancel := context.WithCancel(parent)
	return &Activation{ctx: ctx, cancel: cancel}
}

// Begin links the caller to this activation. A nil activation or cancelled interval rejects admission.
func (a *Activation) Begin(parent context.Context) (context.Context, func()) {
	if a == nil {
		return nil, nil
	}
	a.calls.RLock()
	if a.ctx.Err() != nil {
		a.calls.RUnlock()
		return nil, nil
	}
	ctx, cancel := context.WithCancel(parent)
	unlink := context.AfterFunc(a.ctx, cancel)
	return ctx, func() { unlink(); cancel(); a.calls.RUnlock() }
}

// Close cancels streams and approvals before waiting for admitted operations to return.
func (a *Activation) Close() {
	a.cancel()
	a.calls.Lock()
	a.calls.Unlock()
}
