package mail

import (
	"github.com/gin-gonic/gin"

	mail_domain "github.com/devin/oh-my-workbench/api/internal/domain/mail"
	mail_req "github.com/devin/oh-my-workbench/api/internal/domain/req/mail"
	mail_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/mail"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

func (h *Router) PushConfig(c *gin.Context) {
	publicKey, configured, err := h.service.PushConfig(c.Request.Context())
	if err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, mail_resp.PushConfigResponse{PublicKey: publicKey, MailConfigured: configured})
}

func (h *Router) Subscribe(c *gin.Context) {
	var input mail_req.SubscribePushRequest
	if !bind(c, &input) {
		return
	}
	if err := h.service.SubscribePush(c.Request.Context(), auth_router.CurrentUserID(c), input); err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, nil)
}

func (h *Router) Unsubscribe(c *gin.Context) {
	var input mail_req.UnsubscribeRequest
	if !bind(c, &input) {
		return
	}
	if input.Endpoint == "" || len(input.Endpoint) > 4096 {
		mailError(c, mail_domain.ErrInvalid)
		return
	}
	if err := h.service.RemoveSubscription(c.Request.Context(), auth_router.CurrentUserID(c), input.Endpoint); err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, nil)
}
