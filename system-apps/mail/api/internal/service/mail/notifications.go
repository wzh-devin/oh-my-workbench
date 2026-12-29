package mail

import (
	"context"

	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	mail_req "github.com/devin/oh-my-workbench-mail/api/internal/domain/req/mail"
	"github.com/devin/oh-my-workbench-mail/api/internal/repository"
)

// PushConfig exposes only the public subscription key and credential availability.
func (s *Service) PushConfig() (string, bool) {
	return s.options.VAPIDPublicKey, s.cipher != nil
}

func (s *Service) ChangeMessage(ctx context.Context, userID, id int64, input mail_req.UpdateMessageRequest) (repository.MailMessage, error) {
	message, err := s.repository.MailMessage.ChangeMessage(ctx, userID, id, input)
	if err == nil {
		s.repository.MailEvents.Changed(ctx, userID)
	}
	return message, err
}

func (s *Service) Sync(ctx context.Context, userID, id int64) (repository.MailSyncJob, error) {
	if s.cipher == nil {
		return repository.MailSyncJob{}, mail_domain.ErrDisabled
	}
	return s.repository.MailSyncJob.Enqueue(ctx, userID, id, "manual")
}

func (s *Service) Job(ctx context.Context, userID, id int64) (repository.MailSyncJob, error) {
	return s.repository.MailSyncJob.Job(ctx, userID, id)
}

func (s *Service) RemoveSubscription(ctx context.Context, userID int64, endpoint string) error {
	return s.repository.PushSubscription.RemoveSubscription(ctx, userID, endpoint)
}

func (s *Service) Notifications(ctx context.Context, userID, before int64) ([]repository.MailNotificationView, error) {
	return s.repository.MailNotification.Notifications(ctx, userID, before)
}

func (s *Service) ReadNotifications(ctx context.Context, userID int64, ids []int64, all bool) error {
	if err := s.repository.MailNotification.ReadNotifications(ctx, userID, ids, all); err != nil {
		return err
	}
	s.repository.MailEvents.Changed(ctx, userID)
	return nil
}

func (s *Service) SetNotifications(ctx context.Context, userID int64, enabled bool) error {
	if err := s.repository.User.SetNotifications(ctx, userID, enabled); err != nil {
		return err
	}
	s.repository.MailEvents.Changed(ctx, userID)
	return nil
}

func (s *Service) SubscribeEvents(ctx context.Context, userID int64) (<-chan *repository.MailEvent, func() error, error) {
	return s.repository.MailEvents.Subscribe(ctx, userID)
}
