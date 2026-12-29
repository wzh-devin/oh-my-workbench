package mail

import (
	"github.com/gin-gonic/gin"

	mail_req "github.com/devin/oh-my-workbench-mail/api/internal/domain/req/mail"
	"github.com/devin/oh-my-workbench-mail/api/internal/shared/response"
)

func (h *Router) Accounts(c *gin.Context) {
	out, err := h.service.Accounts(c.Request.Context(), c.GetInt64(OwnerKey))
	if err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, mapSlice(out, fromAccountView))
}

func (h *Router) SaveAccount(c *gin.Context) {
	var input mail_req.SaveAccountRequest
	if !bind(c, &input) {
		return
	}
	id, ok := mutationID(c, input.ID)
	if !ok {
		return
	}
	out, err := h.service.SaveAccount(c.Request.Context(), c.GetInt64(OwnerKey), id, input)
	if err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, fromAccountView(out))
}
