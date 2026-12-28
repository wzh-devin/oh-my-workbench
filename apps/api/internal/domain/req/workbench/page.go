package workbench

import "encoding/json"

type RecordPageRequest struct {
	PageNum  int      `json:"pageNum"`
	PageSize int      `json:"pageSize"`
	Kind     string   `json:"kind"`
	Search   string   `json:"search"`
	Sort     string   `json:"sort"`
	ReadIDs  []string `json:"readIds"`
	Kinds    []string `json:"kinds"`
}

// TaskCommandRequest pins a user gesture to the version the dashboard displayed.
type TaskCommandRequest struct {
	Installation int64           `json:"installation,string" binding:"required,gt=0"`
	Deployment   int64           `json:"deployment,string" binding:"required,gt=0"`
	RequestID    string          `json:"requestId" binding:"required,uuid4"`
	Mode         string          `json:"mode" binding:"required,max=128"`
	Input        json.RawMessage `json:"input" binding:"required"`
}
