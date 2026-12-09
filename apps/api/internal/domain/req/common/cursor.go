package common

type CursorPageRequest struct {
	Limit  int    `json:"limit" form:"limit,default=20" binding:"min=1,max=100"`
	Cursor string `json:"cursor" form:"cursor" binding:"max=2048"`
}
