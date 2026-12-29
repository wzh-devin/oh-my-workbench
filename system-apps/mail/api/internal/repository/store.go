package repository

import "gorm.io/gorm"

type Store struct {
	db               *gorm.DB
	MailAccount      MailAccountRepository
	MailAttachment   MailAttachmentRepository
	MailBody         MailBodyRepository
	MailEvents       MailEventsRepository
	MailMailbox      MailMailboxRepository
	MailMessage      MailMessageRepository
	MailNotification MailNotificationRepository
	MailPushDelivery MailPushDeliveryRepository
	MailSyncJob      MailSyncJobRepository
	PushSubscription PushSubscriptionRepository
	User             UserRepository
}

// New binds application repositories to a database or transaction.
func New(db *gorm.DB) *Store {
	s := &Store{db: db}
	s.MailAccount = MailAccountRepository{s}
	s.MailAttachment = MailAttachmentRepository{s}
	s.MailBody = MailBodyRepository{s}

	s.MailMailbox = MailMailboxRepository{s}
	s.MailMessage = MailMessageRepository{s}
	s.MailNotification = MailNotificationRepository{s}
	s.MailPushDelivery = MailPushDeliveryRepository{s}
	s.MailSyncJob = MailSyncJobRepository{s}
	s.PushSubscription = PushSubscriptionRepository{s}
	s.User = UserRepository{s}
	return s
}
