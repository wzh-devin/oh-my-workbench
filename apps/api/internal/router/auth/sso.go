package auth

import (
	"errors"
	"net/http"
	"net/url"

	"github.com/gin-gonic/gin"

	"github.com/devin/oh-my-workbench/api/internal/config"
	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	auth_service "github.com/devin/oh-my-workbench/api/internal/service/auth"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

// StartLogin begins a third-party login without disclosing any linked identities.
func (h Router) StartLogin(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8192)
	var input struct {
		From string `json:"from" binding:"max=4096"`
	}
	if c.ShouldBindJSON(&input) != nil {
		authError(c, auth_domain.ErrInput)
		return
	}
	h.startSSO(c, auth_service.Authorization{From: input.From})
}

// ManageLogin requires the current password before changing sign-in methods.
func (h Router) ManageLogin(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var input struct {
		Password string `json:"password" binding:"required,min=6,max=24"`
	}
	if c.ShouldBindJSON(&input) != nil {
		authError(c, auth_domain.ErrPasswordInput)
		return
	}
	ctx, id := c.Request.Context(), CurrentUserID(c)
	switch c.Param("action") {
	case auth_domain.SSOBind:
		if err := h.service.VerifyPassword(ctx, id, input.Password); err != nil {
			authError(c, err)
			return
		}
		h.startSSO(c, auth_service.Authorization{Session: CurrentSessionKey(c)})
	case auth_domain.SSOUnbind:
		if err := h.service.UnbindSSO(ctx, id, c.Param("provider"), input.Password); err != nil {
			authError(c, err)
			return
		}
		response.Success(c, nil)
	default:
		authError(c, auth_domain.ErrInput)
	}
}

// startSSO binds the authorization to the initiating browser, including anonymous login.
func (h Router) startSSO(c *gin.Context, flow auth_service.Authorization) {
	target, verifier, err := h.service.StartSSO(c.Request.Context(), c.Param("provider"), c.GetHeader("Origin"), c.ClientIP(), flow)
	if err != nil {
		authError(c, err)
		return
	}
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(auth_domain.AuthorizationCookie, verifier, int(auth_domain.AuthorizationDuration.Seconds()), "/api/auth/sso", "", config.Get().CookieSecure, true)
	response.Success(c, gin.H{"url": target})
}

// Callback redirects only to fixed UI routes. The login page validates the original local destination.
func (h Router) Callback(c *gin.Context) {
	c.Header("Referrer-Policy", "no-referrer")
	verifier, err := c.Cookie(auth_domain.AuthorizationCookie)
	if err != nil || c.Query("state") == "" {
		c.Redirect(http.StatusSeeOther, "/login?sso="+auth_domain.SSOExpired)
		return
	}
	name := c.Param("provider")
	ctx := c.Request.Context()
	flow, err := h.service.TakeSSO(ctx, name, c.Query("state"), verifier)
	if err != nil {
		if !errors.Is(err, auth_domain.ErrSSOExpired) {
			logging.Error(ctx, "auth.sso.state", err)
		}
		c.Redirect(http.StatusSeeOther, "/login?sso="+auth_domain.SSOExpired)
		return
	}
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(auth_domain.AuthorizationCookie, "", -1, "/api/auth/sso", "", config.Get().CookieSecure, true)
	destination := "/login?from=" + url.QueryEscape(flow.From) + "&sso="
	if flow.Session != "" {
		destination = "/settings/security?sso="
	}
	if c.Query("code") == "" || c.Query("error") != "" {
		c.Redirect(http.StatusSeeOther, destination+auth_domain.SSOCancelled)
		return
	}
	var bindingToken string
	if flow.Session != "" {
		if flow.Session != CurrentSessionKey(c) {
			c.Redirect(http.StatusSeeOther, destination+auth_domain.SSOExpired)
			return
		}
		bindingToken = requestToken(c)
	}
	value, err := h.service.FinishSSO(ctx, name, c.Query("code"), verifier, bindingToken)
	switch {
	case errors.Is(err, auth_domain.ErrSSOUnlinked):
		destination += auth_domain.SSOUnlinked
	case errors.Is(err, auth_domain.ErrIdentityConflict):
		destination += auth_domain.SSOConflict
	case errors.Is(err, auth_domain.ErrSSOExpired), errors.Is(err, auth_domain.ErrUnauthorized):
		destination += auth_domain.SSOExpired
	case err != nil:
		logging.Error(ctx, "auth.sso.callback", err)
		destination += auth_domain.SSOFailed
	case flow.Session != "":
		destination += auth_domain.SSOBound
	default:
		h.setCookie(c, value, int(auth_domain.SessionDuration.Seconds()))
		destination += auth_domain.SSOSignedIn
	}
	c.Redirect(http.StatusSeeOther, destination)
}
