package mail

import (
	"github.com/gin-gonic/gin"

	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	mail_req "github.com/devin/oh-my-workbench-mail/api/internal/domain/req/mail"
	mail_resp "github.com/devin/oh-my-workbench-mail/api/internal/domain/resp/mail"
	"github.com/devin/oh-my-workbench-mail/api/internal/shared/response"
)

// PushConfig reports browser subscription support without exposing private keys.
func (h *Router) PushConfig(c *gin.Context) {
	publicKey, configured := h.service.PushConfig()
	response.Success(c, mail_resp.PushConfigResponse{PublicKey: publicKey, MailConfigured: configured})
}

func (h *Router) Subscribe(c *gin.Context) {
	var input mail_req.SubscribePushRequest
	if !bind(c, &input) {
		return
	}
	if err := h.service.SubscribePush(c.Request.Context(), c.GetInt64(OwnerKey), input); err != nil {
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
	if err := h.service.RemoveSubscription(c.Request.Context(), c.GetInt64(OwnerKey), input.Endpoint); err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, nil)
}
