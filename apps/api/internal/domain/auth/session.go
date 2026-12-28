package auth

import "time"

const (
	SessionCookie   = "omw_session"
	RedisKeyPrefix  = "auth"
	RedisSessionKey = RedisKeyPrefix + ":session"
	SessionDuration = 12 * time.Hour
)

const (
	AuthorizationDuration = 5 * time.Minute
	AuthorizationCookie   = "omw_oauth"
)
