package repository

import (
	"context"
	"gorm.io/gorm"
	"time"
)

// NotificationsEnabled独立读取偏好，不附带邮件列表或统计。
func (r *UserRepository) NotificationsEnabled(ctx context.Context, userID int64) (bool, error) {
	var enabled bool
	err := r.db.WithContext(ctx).Table("mail_owner").Select("mail_notifications_enabled").Where("id=?", userID).Scan(&enabled).Error
	return enabled, err
}

func (r *UserRepository) SetNotifications(ctx context.Context, userID int64, enabled bool) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Table("mail_owner").Where("id = ?", userID).Update("mail_notifications_enabled", enabled).Error; err != nil {
			return err
		}
		if !enabled {
			return tx.Model(&MailPushDelivery{}).Where("user_id = ? AND status IN ?", userID, []string{"queued", "running"}).Updates(map[string]any{"status": "canceled", "lease_token": nil, "lease_until": nil, "updated_at": time.Now().UTC()}).Error
		}
		return nil
	})
}

type UserRepository struct{ *Store }
