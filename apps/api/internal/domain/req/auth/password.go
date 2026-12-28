package auth

import "encoding/json"

type PasswordRequest struct {
	Current string `json:"currentPassword" binding:"required,min=6,max=24"`
	Next    string `json:"newPassword" binding:"required,min=6,max=24"`
}

// VerificationRequest binds an account check to one application session and its opaque challenge.
type VerificationRequest struct {
	Session    string          `json:"session" binding:"required,len=64,hexadecimal"`
	Challenge  string          `json:"challenge" binding:"required,len=64,hexadecimal"`
	Password   string          `json:"password" binding:"omitempty,min=6,max=24"`
	Credential json.RawMessage `json:"credential"`
}
