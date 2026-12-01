package agent

import (
	"encoding/json"
	"time"

	common_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/common"
)

type SessionResponse struct {
	ID         int64           `json:"id,string"`
	Title      string          `json:"title"`
	Version    int             `json:"version"`
	Config     json.RawMessage `json:"config"`
	ArchivedAt *time.Time      `json:"archivedAt,omitempty"`
	CreatedAt  time.Time       `json:"createdAt"`
	UpdatedAt  time.Time       `json:"updatedAt"`
}

type SessionDetailResponse struct {
	Session     SessionResponse                                 `json:"session"`
	Messages    common_resp.CursorPageResponse[MessageResponse] `json:"messages"`
	ActiveRun   *ActiveRunResponse                              `json:"activeRun"`
	SnapshotSeq int64                                           `json:"snapshotSeq,string"`
	EventSeq    int64                                           `json:"eventSeq,string"`
}

type MessageResponse struct {
	ID         int64                 `json:"id,string"`
	RunID      int64                 `json:"runId,string"`
	MessageSeq int64                 `json:"messageSeq,string"`
	Role       string                `json:"role"`
	Status     string                `json:"status"`
	Parts      []MessagePartResponse `json:"parts"`
	CreatedAt  time.Time             `json:"createdAt"`
	UpdatedAt  time.Time             `json:"updatedAt"`
}

type MessagePartResponse struct {
	Type string  `json:"type"`
	Text *string `json:"text,omitempty"`
	Name string  `json:"name,omitempty"`
	Href string  `json:"href,omitempty"`
}

type ActiveRunResponse struct {
	ID             int64  `json:"id,string"`
	InputMessageID int64  `json:"inputMessageId,string"`
	Status         string `json:"status"`
}
