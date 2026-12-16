package auth

import "time"

const (
	SessionCookie   = "omw_session"
	RedisKeyPrefix  = "auth"
	RedisSessionKey = RedisKeyPrefix + ":session"
	SessionDuration = 12 * time.Hour
)
