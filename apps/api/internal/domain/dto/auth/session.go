package auth

import auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"

type CachedSession struct {
	auth_resp.UserResponse
	Version int64 `json:"version"`
}
