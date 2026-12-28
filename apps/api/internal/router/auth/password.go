package auth

import (
	"bytes"
	"errors"
	"github.com/gin-gonic/gin"
	"io"
	"net/http"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	auth_req "github.com/devin/oh-my-workbench/api/internal/domain/req/auth"
	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	app_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	auth_service "github.com/devin/oh-my-workbench/api/internal/service/auth"
	"github.com/devin/oh-my-workbench/api/internal/service/gateway"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

// RegisterSecurityRoutes manages platform passwords, linked logins and passkeys under RequireSession.
func (h Router) RegisterSecurityRoutes(r *gin.RouterGroup) {
	r.GET("", logging.SensitiveBody, h.Security)
	r.POST("/sso/:provider/:action", logging.SensitiveBody, h.ManageLogin)
	h.passkeys(r.Group("/passkeys", logging.SensitiveBody))
	r.POST("/password", h.ChangePassword)
}

func (h Router) Security(c *gin.Context) {
	state, err := h.service.Security(c.Request.Context(), CurrentUserID(c))
	if err != nil {
		authError(c, err)
		return
	}
	response.Success(c, state)
}

func (h Router) ChangePassword(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4096)
	var req auth_req.PasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.Fail(c, http.StatusBadRequest, "请输入当前密码和 6–24 个字符的新密码")
		return
	}
	value, err := h.service.ChangePassword(c.Request.Context(), CurrentUserID(c), req.Current, req.Next)
	if err != nil {
		authError(c, err)
		return
	}
	h.setCookie(c, value, int(auth_domain.SessionDuration.Seconds()))
	response.Success(c, auth_resp.TokenResponse{Token: value})
}

// passkeys restricts registration and revocation to an authenticated, same-origin browser.
func (h Router) passkeys(r *gin.RouterGroup) {
	for _, path := range []string{"/status", "/register/begin", "/register/finish", "/delete"} {
		r.POST(path, func(c *gin.Context) {
			origin, err := auth_service.PasskeyOrigin(c.Request)
			if err != nil {
				authError(c, err)
				return
			}
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
			ctx, user, session := c.Request.Context(), CurrentUserID(c), CurrentSessionKey(c)
			var data any
			switch path {
			case "/status":
				var enabled bool
				enabled, err = h.service.PasskeyStatus(ctx, user, origin)
				data = gin.H{"enabled": enabled}
			case "/register/finish":
				err = h.service.FinishCeremony(ctx, user, session, origin, auth_domain.PasskeyRegister, c.Request)
			case "/register/begin", "/delete":
				var input struct {
					Password string `json:"password" binding:"required,min=6,max=24"`
				}
				if c.ShouldBindJSON(&input) != nil {
					authError(c, auth_domain.ErrInput)
					return
				}
				if path == "/delete" {
					err = h.service.DeletePasskey(ctx, user, origin, input.Password)
				} else {
					data, err = h.service.BeginPasskey(ctx, user, session, origin, auth_domain.PasskeyRegister, input.Password)
				}
			}
			if err != nil {
				authError(c, err)
				return
			}
			response.Success(c, data)
		})
	}
}

// RegisterVerificationRoutes keeps account credentials on the workbench origin during application step-up.
func (h Router) RegisterVerificationRoutes(r *gin.RouterGroup, g *gateway.Gateway) {
	for _, path := range []string{"/status", "/password", "/begin", "/finish"} {
		r.POST(path, logging.SensitiveBody, func(c *gin.Context) {
			origin, err := auth_service.PasskeyOrigin(c.Request)
			if err != nil {
				authError(c, err)
				return
			}
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
			var input auth_req.VerificationRequest
			if c.ShouldBindJSON(&input) != nil {
				authError(c, auth_domain.ErrInput)
				return
			}
			ctx, user, parent := c.Request.Context(), CurrentUserID(c), CurrentSessionKey(c)
			app, target, err := g.VerificationTarget(ctx, user, parent, input.Session)
			if errors.Is(err, app_domain.ErrCodeExpired) || errors.Is(err, app_domain.ErrNotDeployed) {
				response.Fail(c, 409, "应用会话已失效，请重新打开应用")
				return
			}
			if err != nil {
				authError(c, err)
				return
			}
			// Scope each proof to the initiating session and its single-use challenge.
			scope := parent + ":verify:" + input.Session + ":" + input.Challenge
			switch path {
			case "/status":
				enabled, err := h.service.PasskeyStatus(ctx, user, origin)
				if err != nil {
					authError(c, err)
					return
				}
				response.Success(c, gin.H{"enabled": enabled, "origin": target})
				return
			case "/begin":
				options, err := h.service.BeginPasskey(ctx, user, scope, origin, auth_domain.PasskeyLogin, "")
				if err != nil {
					authError(c, err)
					return
				}
				response.Success(c, options)
				return
			case "/finish":
				c.Request.Body = io.NopCloser(bytes.NewReader(input.Credential))
				err = h.service.FinishCeremony(ctx, user, scope, origin, auth_domain.PasskeyLogin, c.Request)
			case "/password":
				err = h.service.VerifyPassword(ctx, user, input.Password)
			}
			if err != nil {
				authError(c, err)
				return
			}
			proof, err := g.VerificationProof(app, user, input.Session, input.Challenge)
			if err != nil {
				authError(c, err)
				return
			}
			response.Success(c, gin.H{"origin": target, "proof": proof})
		})
	}
}
