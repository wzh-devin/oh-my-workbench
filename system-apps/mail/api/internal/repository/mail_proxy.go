package repository

import (
	"context"

	"gorm.io/gorm"

	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
)

type MailProxy struct {
	ID              int64
	ProxyVersion    int
	ProxyCiphertext []byte
}

// MailProxy loads the single workspace owner's encrypted network preferences.
func (r *UserRepository) MailProxy(ctx context.Context) (MailProxy, error) {
	var row MailProxy
	err := r.db.WithContext(ctx).Table("mail_owner").Select("id, proxy_version, proxy_ciphertext").Where("singleton").Take(&row).Error
	return row, err
}

// SaveMailProxy fences affected listeners in the same transaction as the versioned update.
func (r *UserRepository) SaveMailProxy(ctx context.Context, userID int64, version int, ciphertext []byte, changed []string) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		result := tx.Table("mail_owner").Where("id = ? AND proxy_version = ?", userID, version).
			Updates(map[string]any{"proxy_ciphertext": ciphertext, "proxy_version": version + 1})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return mail_domain.ErrConflict
		}
		for _, service := range changed {
			if err := InvalidateMailLeases(tx, userID, service); err != nil {
				return err
			}
		}
		return nil
	})
}
