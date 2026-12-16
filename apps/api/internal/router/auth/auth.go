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

// CurrentSessionKey 仅在 RequireSession 之后使用；业务租约不持久化原始凭证。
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

func authError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, auth_domain.ErrCredentials), errors.Is(err, auth_domain.ErrUnauthorized):
		response.Fail(c, http.StatusUnauthorized, err.Error())
	case errors.Is(err, auth_domain.ErrCurrentPassword), errors.Is(err, auth_domain.ErrPasswordInput), errors.Is(err, auth_domain.ErrPasswordUnchanged):
		response.Fail(c, http.StatusBadRequest, err.Error())
	case errors.Is(err, auth_domain.ErrInitialized), errors.Is(err, auth_domain.ErrUsername), errors.Is(err, auth_domain.ErrPasswordConflict):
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

func (h Router) Status(c *gin.Context) {
	initialized, err := h.service.Initialized(c.Request.Context())
	if err != nil {
		authError(c, err)
		return
	}
	response.Success(c, auth_resp.InitializationStatusResponse{Initialized: initialized})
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

// Me returns the authenticated session and the same legacy app identifiers registered for this process.
func (h Router) Me(c *gin.Context) {
	response.Success(c, auth_resp.CurrentSessionResponse{
		SessionResponse: c.MustGet("auth.session").(auth_resp.SessionResponse), LegacyApps: h.LegacyApps,
	})
}

func (h Router) Logout(c *gin.Context) {
	if err := h.service.Logout(c.Request.Context(), requestToken(c)); err != nil {
		authError(c, err)
		return
	}
	h.setCookie(c, "", -1)
	response.Success(c, nil)
}
