package auth

type ProfileRequest struct {
	Name   string `json:"name" binding:"required,max=100"`
	Email  string `json:"email" binding:"omitempty,max=256,email"`
	Avatar []byte `json:"avatar" binding:"max=131072"`
}
