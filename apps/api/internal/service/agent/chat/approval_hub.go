package chat

import (
	"context"
	"errors"
	"sync"
)

var ErrApprovalNotFound = errors.New("approval request not found or already resolved")

// ApprovalDecision 表示用户对单次高危工具调用的审批决议。
type ApprovalDecision struct {
	Approved bool
	Reason   string
}

type pendingApproval struct {
	sessionID int64
	runID     int64
	ch        chan ApprovalDecision
}

// approvalHub 管理正在等待前端确认的高危工具审批请求，支持取消联动与防泄漏清理。
type approvalHub struct {
	mu      sync.Mutex
	pending map[string]*pendingApproval
}

func newApprovalHub() *approvalHub {
	return &approvalHub{pending: make(map[string]*pendingApproval)}
}

// Wait 注册审批项并阻塞等待决议；ctx 取消（例如用户点停止）时立刻返回并清理。
func (h *approvalHub) Wait(ctx context.Context, approvalID string, sessionID, runID int64) (ApprovalDecision, error) {
	item := &pendingApproval{
		sessionID: sessionID,
		runID:     runID,
		ch:        make(chan ApprovalDecision, 1),
	}
	h.mu.Lock()
	h.pending[approvalID] = item
	h.mu.Unlock()

	defer func() {
		h.mu.Lock()
		delete(h.pending, approvalID)
		h.mu.Unlock()
	}()

	select {
	case decision := <-item.ch:
		return decision, nil
	case <-ctx.Done():
		return ApprovalDecision{Approved: false, Reason: "已取消执行"}, ctx.Err()
	}
}

// Resolve 由前端 HTTP 审批接口调用，唤醒挂起的 gRPC 双向流。
func (h *approvalHub) Resolve(sessionID, runID int64, approvalID string, decision ApprovalDecision) error {
	h.mu.Lock()
	item, ok := h.pending[approvalID]
	if !ok || item.sessionID != sessionID || item.runID != runID {
		h.mu.Unlock()
		return ErrApprovalNotFound
	}
	delete(h.pending, approvalID)
	h.mu.Unlock()

	item.ch <- decision
	return nil
}
