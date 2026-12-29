package auth

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/devin/oh-my-workbench/api/internal/config"
	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	auth_req "github.com/devin/oh-my-workbench/api/internal/domain/req/auth"
	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	"github.com/devin/oh-my-workbench/api/internal/shared/password"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

// CurrentSessionKey 只计算会话摘要以关联请求，授权仍由登录态校验负责。
func CurrentSessionKey(c *gin.Context) string {
	digest := sha256.Sum256([]byte(requestToken(c)))
	return hex.EncodeToString(digest[:])
}

func readCredentials(c *gin.Context) (auth_req.CredentialsRequest, bool) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var req auth_req.CredentialsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.Fail(c, http.StatusBadRequest, "用户名或密码格式错误")
		return req, false
	}
	req.Username = strings.TrimSpace(req.Username)
	if req.Username == "" {
		response.Fail(c, http.StatusBadRequest, "请输入用户名")
		return req, false
	}
	return req, true
}

// authError translates login and credential failures into the account API envelope.
func authError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, auth_domain.ErrCredentials), errors.Is(err, auth_domain.ErrUnauthorized):
		response.Fail(c, http.StatusUnauthorized, err.Error())
	case errors.Is(err, auth_domain.ErrSSOUnavailable), errors.Is(err, auth_domain.ErrInput), errors.Is(err, auth_domain.ErrPasskeyVerification), errors.Is(err, auth_domain.ErrPasskeyExpired), errors.Is(err, auth_domain.ErrPasskeyMissing), errors.Is(err, auth_domain.ErrCurrentPassword), errors.Is(err, auth_domain.ErrPasswordInput), errors.Is(err, auth_domain.ErrPasswordUnchanged):
		response.Fail(c, http.StatusBadRequest, err.Error())
	case errors.Is(err, auth_domain.ErrPasskeyChanged), errors.Is(err, auth_domain.ErrInitialized), errors.Is(err, auth_domain.ErrUsername), errors.Is(err, auth_domain.ErrPasswordConflict):
		response.Fail(c, http.StatusConflict, err.Error())
	case errors.Is(err, auth_domain.ErrRateLimited):
		c.Header("Retry-After", "60")
		response.Fail(c, http.StatusTooManyRequests, err.Error())
	case errors.Is(err, password.ErrBusy):
		response.Fail(c, http.StatusServiceUnavailable, "请稍后重试")
	default:
		logging.Error(c.Request.Context(), "auth.failed", err)
		response.Fail(c, http.StatusServiceUnavailable, "认证服务暂不可用，请重试")
	}
}

// setCookie confines the workbench session to the API on the current host.
func (h Router) setCookie(c *gin.Context, value string, maxAge int) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(auth_domain.SessionCookie, value, maxAge, "/api", "", config.Get().CookieSecure, true)
}

func (h Router) Login(c *gin.Context) {
	req, ok := readCredentials(c)
	if !ok {
		return
	}
	user, value, err := h.service.Login(c.Request.Context(), req.Username, req.Password)
	if err != nil {
		authError(c, err)
		return
	}
	h.setCookie(c, value, int(auth_domain.SessionDuration.Seconds()))
	response.Success(c, auth_resp.LoginResponse{Token: value, User: user})
}

func (h Router) InitSystemAdmin(c *gin.Context) {
	req, ok := readCredentials(c)
	if !ok {
		return
	}
	if err := h.service.InitSystemAdmin(c.Request.Context(), req.Username, req.Password); err != nil {
		authError(c, err)
		return
	}
	response.Success(c, nil)
}

// Status reports initialization and configured third-party sign-in methods.
func (h Router) Status(c *gin.Context) {
	initialized, err := h.service.Initialized(c.Request.Context())
	if err != nil {
		authError(c, err)
		return
	}
	response.Success(c, auth_resp.InitializationStatusResponse{Initialized: initialized, Providers: h.service.EnabledProviders()})
}

// requestToken prefers the host session cookie over an explicit bearer token.
func requestToken(c *gin.Context) string {
	if value, err := c.Cookie(auth_domain.SessionCookie); err == nil && value != "" {
		return value
	}
	header := strings.Fields(c.GetHeader("Authorization"))
	if len(header) == 2 && strings.EqualFold(header[0], "Bearer") {
		return header[1]
	}
	return ""
}

// RequireSession 统一校验签名、Redis 会话和当前账户状态，供受保护路由复用。
func (h Router) RequireSession(c *gin.Context) {
	session, err := h.service.Authenticate(c.Request.Context(), requestToken(c))
	if err != nil {
		authError(c, err)
		return
	}
	c.Set("auth.session", session)
	c.Next()
}

// Me returns the verified session independently of the application catalog.
func (h Router) Me(c *gin.Context) {
	session, err := h.service.Me(c.Request.Context(), c.MustGet("auth.session").(auth_resp.SessionResponse))
	if err != nil {
		authError(c, err)
		return
	}
	response.Success(c, session)
}

func (h Router) Logout(c *gin.Context) {
	if err := h.service.Logout(c.Request.Context(), requestToken(c)); err != nil {
		authError(c, err)
		return
	}
	h.setCookie(c, "", -1)
	response.Success(c, nil)
}

// SaveProfile updates the signed-in user's profile and returns its normalized representation.
func (h Router) SaveProfile(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 192<<10)
	var input auth_req.ProfileRequest
	if c.ShouldBindJSON(&input) != nil {
		response.Fail(c, http.StatusBadRequest, "请检查个人资料和头像格式")
		return
	}
	session := c.MustGet("auth.session").(auth_resp.SessionResponse)
	user, err := h.service.SaveProfile(c.Request.Context(), session.User, input)
	if err != nil {
		authError(c, err)
		return
	}
	response.Success(c, user)
}
