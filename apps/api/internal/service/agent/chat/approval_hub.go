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

// Wait 先注册审批再发布通知，保证客户端收到通知后可以立即提交决议。
func (h *approvalHub) Wait(ctx context.Context, approvalID string, sessionID, runID int64, publish func() error) (ApprovalDecision, error) {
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

	if err := publish(); err != nil {
		return ApprovalDecision{Reason: "发送审批通知失败"}, err
	}

	select {
	case decision := <-item.ch:
		return decision, nil
	case <-ctx.Done():
		return ApprovalDecision{Approved: false, Reason: "已取消执行"}, ctx.Err()
	}
}

// Resolve 先提交审批已处理事件，再唤醒挂起的 gRPC 流。写入失败时保留待审批项供重试。
func (h *approvalHub) Resolve(sessionID, runID int64, approvalID string, decision ApprovalDecision, publish func() error) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	item, ok := h.pending[approvalID]
	if !ok || item.sessionID != sessionID || item.runID != runID {
		return ErrApprovalNotFound
	}
	if err := publish(); err != nil {
		return err
	}
	delete(h.pending, approvalID)

	item.ch <- decision
	return nil
}
