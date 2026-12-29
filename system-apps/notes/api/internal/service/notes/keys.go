package notes

import (
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"errors"
	"slices"

	domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
	"github.com/devin/oh-my-workbench-notes/api/internal/repository"
	"gorm.io/gorm"
)

// NewService pins key fingerprints before accepting traffic. A restore needs both the data and the original secrets.
func NewService(db *gorm.DB, config []byte) (*Service, error) {
	raw, err := decodeKeyring(config)
	if err != nil {
		return nil, err
	}
	keys, err := newKeyring(raw)
	if err != nil {
		return nil, err
	}
	err = db.Transaction(func(tx *gorm.DB) error {
		var ids []string
		if err := tx.Raw("SELECT key_id FROM omw_note UNION SELECT key_id FROM omw_note_revision UNION SELECT key_id FROM note_attachment").Scan(&ids).Error; err != nil {
			return err
		}
		for _, id := range ids {
			if keys.ciphers[id] == nil {
				return domain.ErrUnavailable
			}
		}
		for id, key := range raw.Keys {
			hash := sha256.Sum256([]byte(key))
			var stored []byte
			err := tx.Raw("SELECT fingerprint FROM note_key WHERE id=?", id).Row().Scan(&stored)
			if errors.Is(err, sql.ErrNoRows) {
				if slices.Contains(ids, id) {
					return domain.ErrUnavailable
				}
				if err := tx.Exec("INSERT INTO note_key(id,fingerprint) VALUES (?,?)", id, hash[:]).Error; err != nil {
					return err
				}
			} else if err != nil {
				return err
			} else if subtle.ConstantTimeCompare(hash[:], stored) != 1 {
				return domain.ErrUnavailable
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &Service{
		repo: repository.New(db), keys: keys,
		grants: accessState{entries: map[string]grant{}},
	}, nil
}
