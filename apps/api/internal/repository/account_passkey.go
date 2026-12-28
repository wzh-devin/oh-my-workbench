package repository

import (
	"context"
	"encoding/json"

	"gorm.io/gorm"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
)

type AccountPasskey struct {
	UserID     int64  `gorm:"primaryKey;autoIncrement:false"`
	RPID       string `gorm:"primaryKey;column:rp_id"`
	UserHandle []byte
	Credential json.RawMessage `gorm:"type:jsonb"`
	Version    int
}

// TableName identifies account credentials.
func (AccountPasskey) TableName() string { return "omw_account_passkey" }

// Passkey loads a credential for the exact relying party.
func (r *AccountPasskeyRepository) Passkey(ctx context.Context, user int64, rp string) (AccountPasskey, error) {
	var out AccountPasskey
	err := r.db.WithContext(ctx).Where("user_id=? AND rp_id=?", user, rp).First(&out).Error
	if err == gorm.ErrRecordNotFound {
		return out, auth_domain.ErrPasskeyMissing
	}
	return out, err
}

// SavePasskey checks the credential revision under the account lock. A revoked/replaced credential cannot be resurrected by an earlier in-flight ceremony.
func (r *AccountPasskeyRepository) SavePasskey(ctx context.Context, record AccountPasskey, expected int) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SELECT id FROM omw_user WHERE id=? FOR UPDATE", record.UserID).Error; err != nil {
			return err
		}
		var old AccountPasskey
		err := tx.Where("user_id=? AND rp_id=?", record.UserID, record.RPID).First(&old).Error
		if err != nil && err != gorm.ErrRecordNotFound {
			return err
		}
		if old.Version != expected {
			return auth_domain.ErrPasskeyChanged
		}
		record.Version = expected + 1
		return tx.Save(&record).Error
	})
}

// DeletePasskey invalidates pending ceremonies by advancing the version.
func (r *AccountPasskeyRepository) DeletePasskey(ctx context.Context, user int64, rp string) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SELECT id FROM omw_user WHERE id=? FOR UPDATE", user).Error; err != nil {
			return err
		}
		return tx.Model(&AccountPasskey{}).Where("user_id=? AND rp_id=?", user, rp).Updates(map[string]any{"credential": nil, "version": gorm.Expr("version+1")}).Error
	})
}

type AccountPasskeyRepository struct{ *Store }
