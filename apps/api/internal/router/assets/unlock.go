package assets

import (
	"net/http"

	"github.com/gin-gonic/gin"

	asset_req "github.com/devin/oh-my-workbench/api/internal/domain/req/assets"
	asset_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/assets"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
	note_service "github.com/devin/oh-my-workbench/api/internal/service/notes"
)

// unlock verifies the login password; the lease is bound to the login session so <img>/<video> requests share it.
func (h *Router) unlock(c *gin.Context) {
	var input asset_req.UnlockRequest
	if !read(c, &input) {
		return
	}
	until, err := h.service.Unlock(c.Request.Context(), auth_router.CurrentUserID(c), auth_router.CurrentSessionKey(c), input.Password)
	finish(c, asset_resp.UnlockResponse{ExpiresAt: until}, err)
}

// lock revokes the current session's lease.
func (h *Router) lock(c *gin.Context) {
	finish(c, nil, h.service.Lock(c.Request.Context(), auth_router.CurrentUserID(c), auth_router.CurrentSessionKey(c)))
}

// passkeyStatus, beginPasskey and finishPasskey reuse the passkey bound in notes and the same strict origin check.
func (h *Router) passkeyStatus(c *gin.Context) {
	origin, err := note_service.PasskeyOrigin(c.Request)
	if err != nil {
		fail(c, err)
		return
	}
	enabled, err := h.service.PasskeyStatus(c.Request.Context(), auth_router.CurrentUserID(c), origin)
	finish(c, asset_resp.PasskeyStateResponse{Enabled: enabled}, err)
}

func (h *Router) beginPasskey(c *gin.Context) {
	origin, err := note_service.PasskeyOrigin(c.Request)
	if err != nil {
		fail(c, err)
		return
	}
	out, err := h.service.BeginPasskeyUnlock(c.Request.Context(), auth_router.CurrentUserID(c), auth_router.CurrentSessionKey(c), origin)
	finish(c, out, err)
}

func (h *Router) finishPasskey(c *gin.Context) {
	origin, err := note_service.PasskeyOrigin(c.Request)
	if err != nil {
		fail(c, err)
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	until, err := h.service.FinishPasskeyUnlock(c.Request.Context(), auth_router.CurrentUserID(c), auth_router.CurrentSessionKey(c), origin, c.Request)
	finish(c, asset_resp.UnlockResponse{ExpiresAt: until}, err)
}
