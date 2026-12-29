package repository

import (
	"context"
	"time"

	mail_dto "github.com/devin/oh-my-workbench-mail/api/internal/domain/dto/mail"
	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
)

func (r *MailBodyRepository) CacheBody(ctx context.Context, userID, id int64, body mail_dto.MessageBody) error {
	return r.db.WithContext(ctx).Model(&MailMessage{}).Where("user_id = ? AND id = ? AND body_format_version < ?", userID, id, mail_domain.BodyFormatVersion).
		Updates(map[string]any{"body_text": body.Text, "body_html": body.HTML, "body_format_version": mail_domain.BodyFormatVersion, "body_fetched_at": time.Now().UTC(), "preview": mail_domain.Preview(body.Text), "updated_at": time.Now().UTC()}).Error
}

type MailBodyRepository struct{ *Store }
