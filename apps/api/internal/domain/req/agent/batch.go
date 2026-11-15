package agent

import (
	"cmp"
	"slices"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
)

type DeleteItemRequest struct {
	ID      int64 `json:"id,string" binding:"required,min=1"`
	Version int   `json:"version" binding:"required,min=1"`
}

type DeleteBatchRequest struct {
	Items []DeleteItemRequest `json:"items" binding:"required,min=1,max=100,dive"`
}

// SortedItems 不改变请求原切片，统一批量操作顺序并拒绝重复项。
func (r DeleteBatchRequest) SortedItems() ([]DeleteItemRequest, error) {
	if len(r.Items) == 0 || len(r.Items) > 100 {
		return nil, agent_domain.ErrInvalid
	}
	items := slices.Clone(r.Items)
	slices.SortFunc(items, func(a, b DeleteItemRequest) int { return cmp.Compare(a.ID, b.ID) })
	for i, item := range items {
		if item.ID <= 0 || item.Version <= 0 || (i > 0 && items[i-1].ID == item.ID) {
			return nil, agent_domain.ErrInvalid
		}
	}
	return items, nil
}
