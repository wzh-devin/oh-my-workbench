package auth

type UserResponse struct {
	Profile     *ProfileResponse `json:"profile,omitempty"`
	ID          int64            `json:"id,string"`
	Username    string           `json:"username"`
	Email       string           `json:"email"`
	DisplayName string           `json:"displayName"`
	IsAdmin     bool             `json:"isAdmin"`
}

type ProfileResponse struct {
	Avatar []byte `json:"avatar,omitempty"`
}
