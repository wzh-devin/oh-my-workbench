package agent

// WorkspaceServiceLogRequest locates the next complete frame in a service log or scopes a service list to one session.
type WorkspaceServiceLogRequest struct {
	SessionID  string `form:"sessionId" binding:"omitempty,max=64"`
	Cursor     int64  `form:"cursor" binding:"gte=0"`
	LogVersion *int   `form:"logVersion" binding:"omitempty,gte=0"`
	Tail       bool   `form:"tail"`
}
