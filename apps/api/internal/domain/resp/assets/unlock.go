package assets

import "time"

// UnlockResponse tells the client when the session's lease for locked assets expires.
type UnlockResponse struct {
	ExpiresAt time.Time `json:"expiresAt"`
}

// PasskeyStateResponse reports whether a passkey is bound for the current origin.
type PasskeyStateResponse struct {
	Enabled bool `json:"enabled"`
}
