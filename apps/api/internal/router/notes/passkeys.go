package notes

import (
	"net/http"

	"github.com/gin-gonic/gin"

	note_req "github.com/devin/oh-my-workbench/api/internal/domain/req/notes"
	note_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/notes"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
	note_service "github.com/devin/oh-my-workbench/api/internal/service/notes"
)

func (h *Router) passkeys(r *gin.RouterGroup) {
	r.POST("/passkeys/status", func(c *gin.Context) {
		origin, err := note_service.PasskeyOrigin(c.Request)
		if err != nil {
			fail(c, err)
			return
		}
		enabled, err := h.service.PasskeyStatus(c.Request.Context(), auth_router.CurrentUserID(c), origin)
		result(c, note_resp.PasskeyStateResponse{Enabled: enabled}, err)
	})
	for _, kind := range []string{"register", "login"} {
		r.POST("/passkeys/"+kind+"/begin", func(c *gin.Context) {
			origin, err := note_service.PasskeyOrigin(c.Request)
			if err != nil {
				fail(c, err)
				return
			}
			var input note_req.PasswordRequest
			if !bind(c, &input) {
				return
			}
			out, err := h.service.BeginPasskey(c.Request.Context(), auth_router.CurrentUserID(c), accessSession(c), origin, kind, input.Password)
			result(c, out, err)
		})
		r.POST("/passkeys/"+kind+"/finish", func(c *gin.Context) {
			origin, err := note_service.PasskeyOrigin(c.Request)
			if err != nil {
				fail(c, err)
				return
			}
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
			until, err := h.service.FinishPasskey(c.Request.Context(), auth_router.CurrentUserID(c), accessSession(c), origin, kind, c.Request)
			result(c, note_resp.UnlockResponse{ExpiresAt: until}, err)
		})
	}
	r.POST("/passkeys/delete", func(c *gin.Context) {
		origin, err := note_service.PasskeyOrigin(c.Request)
		if err != nil {
			fail(c, err)
			return
		}
		var input note_req.PasswordRequest
		if !bind(c, &input) {
			return
		}
		result(c, nil, h.service.DeletePasskey(c.Request.Context(), auth_router.CurrentUserID(c), origin, input.Password))
	})
}
