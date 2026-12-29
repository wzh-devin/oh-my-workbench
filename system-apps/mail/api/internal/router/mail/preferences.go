package mail

import (
	"github.com/gin-gonic/gin"

	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	mail_req "github.com/devin/oh-my-workbench-mail/api/internal/domain/req/mail"
	mail_resp "github.com/devin/oh-my-workbench-mail/api/internal/domain/resp/mail"
	"github.com/devin/oh-my-workbench-mail/api/internal/shared/response"
)

func (h *Router) Notifications(c *gin.Context) {
	before := int64(0)
	if value := c.Query("before"); value != "" {
		id, err := mail_domain.ParseID(value)
		if err != nil {
			mailError(c, err)
			return
		}
		before = id
	}
	out, err := h.service.Notifications(c.Request.Context(), c.GetInt64(OwnerKey), before)
	if err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, mapSlice(out, fromNotificationView))
}

func (h *Router) ReadNotifications(c *gin.Context) {
	var input mail_req.ReadNotificationsRequest
	if !bind(c, &input) {
		return
	}
	if len(input.IDs) > 200 || !input.All && len(input.IDs) == 0 {
		mailError(c, mail_domain.ErrInvalid)
		return
	}
	ids := []int64{}
	for _, value := range input.IDs {
		id, err := mail_domain.ParseID(value)
		if err != nil {
			mailError(c, err)
			return
		}
		ids = append(ids, id)
	}
	if err := h.service.ReadNotifications(c.Request.Context(), c.GetInt64(OwnerKey), ids, input.All); err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, nil)
}

func (h *Router) Preferences(c *gin.Context) {
	var input mail_req.PreferencesRequest
	if !bind(c, &input) {
		return
	}
	if input.Enabled == nil {
		mailError(c, mail_domain.ErrInvalid)
		return
	}
	if err := h.service.SetNotifications(c.Request.Context(), c.GetInt64(OwnerKey), *input.Enabled); err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, nil)
}

func (h *Router) GetPreferences(c *gin.Context) {
	enabled, err := h.service.NotificationPreferences(c.Request.Context(), c.GetInt64(OwnerKey))
	if err != nil {
		mailError(c, err)
		return
	}
	response.Success(c, mail_resp.NotificationPreferencesResponse{NotificationsEnabled: enabled})
}
