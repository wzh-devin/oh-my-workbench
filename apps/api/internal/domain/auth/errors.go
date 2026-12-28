package auth

import "errors"

var (
	ErrIdentityConflict    = errors.New("该登录方式已绑定，请先解绑")
	ErrSSOUnavailable      = errors.New("第三方登录尚未配置")
	ErrSSOExpired          = errors.New("授权已过期，请重新操作")
	ErrSSOProvider         = errors.New("第三方授权失败，请重试")
	ErrSSOUnlinked         = errors.New("请先使用密码登录并在账号安全中绑定此账号")
	ErrPasskeyChanged      = errors.New("通行密钥已变更，请重新验证")
	ErrPasskeyMissing      = errors.New("尚未绑定通行密钥，请使用登录密码")
	ErrPasskeyExpired      = errors.New("验证已失效，请重新验证")
	ErrPasskeyVerification = errors.New("通行密钥验证失败，请重试或使用登录密码")
	ErrInput               = errors.New("参数错误")
	ErrCredentials         = errors.New("用户名或密码错误")
	ErrInitialized         = errors.New("系统已初始化，请登录")
	ErrUsername            = errors.New("用户名已存在")
	ErrUnauthorized        = errors.New("请先登录")
	ErrRateLimited         = errors.New("登录过于频繁，请稍后再试")
	ErrIntegrity           = errors.New("账号数据不一致")
	ErrCurrentPassword     = errors.New("当前密码不正确")
	ErrPasswordInput       = errors.New("密码需要 6–24 个字符")
	ErrPasswordUnchanged   = errors.New("新密码不能与当前密码相同")
	ErrPasswordConflict    = errors.New("密码已变更，请重新登录后再试")
)
