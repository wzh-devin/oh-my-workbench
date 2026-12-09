package chat

import "sync"

// eventHub 进程内按会话维度的轻量唤醒中心。
// 只传递“数据库已有新事件”的信号，不缓存消息内容；漏掉通知也不丢数据。
type eventHub struct {
	mu   sync.Mutex
	subs map[int64]map[chan struct{}]struct{}
}

func newEventHub() *eventHub {
	return &eventHub{subs: make(map[int64]map[chan struct{}]struct{})}
}

// Subscribe 注册一个会话订阅通道，返回只读信号通道与取消订阅函数。
func (h *eventHub) Subscribe(sessionID int64) (<-chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	if h.subs[sessionID] == nil {
		h.subs[sessionID] = make(map[chan struct{}]struct{})
	}
	h.subs[sessionID][ch] = struct{}{}
	h.mu.Unlock()

	return ch, func() {
		h.mu.Lock()
		if group := h.subs[sessionID]; group != nil {
			delete(group, ch)
			if len(group) == 0 {
				delete(h.subs, sessionID)
			}
		}
		h.mu.Unlock()
	}
}

// Notify 非阻塞唤醒指定会话的所有活跃 SSE 订阅者。
func (h *eventHub) Notify(sessionID int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs[sessionID] {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}
