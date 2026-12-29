package mail

import (
	"encoding/json"

	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
)

type MessagePageRequest struct {
	AccountID   string          `json:"accountId"`
	SearchText  string          `json:"searchText"`
	FilterQuery json.RawMessage `json:"filterQuery"`
	Page        int             `json:"pageNum"`
	PageSize    int             `json:"pageSize"`
	Sort        string          `json:"sort"`
	Archived    bool            `json:"archived"`
	AfterID     string          `json:"afterId"`
}

type UpdateMessageRequest struct {
	ID       string `json:"id,omitempty"`
	Version  int    `json:"version"`
	Read     *bool  `json:"read"`
	Starred  *bool  `json:"starred"`
	Archived *bool  `json:"archived"`
}

type BulkMessagesRequest struct {
	MessagePageRequest
	Action      string             `json:"action"`
	SelectedIDs SelectedMessageIDs `json:"selectedIds,omitempty"`
}

// SelectedMessageIDs 省略时沿用整个查询范围，显式选择必须包含本页的邮件 ID。
type SelectedMessageIDs []int64

// UnmarshalJSON 拒绝 null、空数组和无效 ID，防止选中项操作退化为全量更新。
func (ids *SelectedMessageIDs) UnmarshalJSON(data []byte) error {
	var raw []string
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	if len(raw) == 0 || len(raw) > 100 {
		return mail_domain.ErrInvalid
	}
	values := make(SelectedMessageIDs, len(raw))
	for i, value := range raw {
		id, err := mail_domain.ParseID(value)
		if err != nil {
			return err
		}
		values[i] = id
	}
	*ids = values
	return nil
}
