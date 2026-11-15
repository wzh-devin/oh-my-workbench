package mail

import (
	mail_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/mail"
	mail_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/mail"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

func fromAccount(v repository.MailAccount) mail_resp.AccountResponse {
	return mail_resp.AccountResponse{
		RecordResponse: fromRecord(v.MailRecord),
		Name:           v.Name,
		Provider:       v.Provider,
		Email:          v.Email,
		Enabled:        v.Enabled,
		NotifyEnabled:  v.NotifyEnabled,
		Version:        v.Version,
		LastSyncAt:     v.LastSyncAt,
		LastError:      v.LastError,
	}
}

func fromAccountView(v repository.MailAccountView) mail_resp.AccountDetailResponse {
	return mail_resp.AccountDetailResponse{
		AccountResponse: fromAccount(v.MailAccount),
		Status:          v.Status,
		Unread:          v.Unread,
		Total:           v.Total,
		Host:            v.Host,
		Port:            v.Port,
		TLS:             v.TLS,
		Syncing:         v.Syncing,
	}
}

func fromAttachment(v repository.MailAttachment) mail_resp.AttachmentResponse {
	return mail_resp.AttachmentResponse{RecordResponse: fromRecord(v.MailRecord), Filename: v.Filename, ContentType: v.ContentType, SizeBytes: v.SizeBytes}
}

func fromBulkResult(v mail_dto.BulkResult) mail_resp.BulkMessagesResponse {
	return mail_resp.BulkMessagesResponse{Affected: v.Affected}
}

func fromMessage(v repository.MailMessage) mail_resp.MessageResponse {
	return mail_resp.MessageResponse{
		RecordResponse:  fromRecord(v.MailRecord),
		AccountID:       v.AccountID,
		Sender:          v.Sender,
		Address:         v.Address,
		Subject:         v.Subject,
		Preview:         v.Preview,
		BodyText:        v.BodyText,
		BodyHTML:        v.BodyHTML,
		ReceivedAt:      v.ReceivedAt,
		SizeBytes:       v.SizeBytes,
		IsRead:          v.IsRead,
		IsStarred:       v.IsStarred,
		IsArchived:      v.IsArchived,
		AttachmentCount: v.AttachmentCount,
		Version:         v.Version,
	}
}

func fromMessageView(v repository.MailMessageView) mail_resp.MessageDetailResponse {
	return mail_resp.MessageDetailResponse{MessageResponse: fromMessage(v.MailMessage), Attachments: mapSlice(v.Attachments, fromAttachment), TodoID: v.TodoID}
}

func fromNotification(v repository.MailNotification) mail_resp.NotificationResponse {
	return mail_resp.NotificationResponse{RecordResponse: fromRecord(v.MailRecord), MessageID: v.MessageID, ReadAt: v.ReadAt}
}

func fromNotificationView(v repository.MailNotificationView) mail_resp.NotificationDetailResponse {
	return mail_resp.NotificationDetailResponse{NotificationResponse: fromNotification(v.MailNotification), Subject: v.Subject, Sender: v.Sender}
}

func fromQueryResult(v repository.MailPage) mail_resp.MessagePageResponse {
	return mail_resp.MessagePageResponse{Messages: mapSlice(v.Messages, fromMessage), Total: v.Total, NextAfter: v.NextAfter}
}

func fromRecord(v repository.MailRecord) mail_resp.RecordResponse {
	return mail_resp.RecordResponse{ID: v.ID, CreatedAt: v.CreatedAt, UpdatedAt: v.UpdatedAt}
}

func fromSyncJob(v repository.MailSyncJob) mail_resp.SyncJobResponse {
	return mail_resp.SyncJobResponse{
		RecordResponse: fromRecord(v.MailRecord),
		AccountID:      v.AccountID,
		Trigger:        v.Trigger,
		Status:         v.Status,
		ProcessedCount: v.ProcessedCount,
		StartedAt:      v.StartedAt,
		FinishedAt:     v.FinishedAt,
		LastError:      v.LastError,
	}
}

func mapSlice[T, U any](values []T, convert func(T) U) []U {
	if values == nil {
		return nil
	}
	out := make([]U, len(values))
	for i, v := range values {
		out[i] = convert(v)
	}
	return out
}
