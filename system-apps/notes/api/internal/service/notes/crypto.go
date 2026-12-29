package notes

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"regexp"

	note_dto "github.com/devin/oh-my-workbench-notes/api/internal/domain/dto/notes"
	note_domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
)

type keyring struct {
	active  string
	ciphers map[string]cipher.AEAD
}

func decodeKeyring(data []byte) (note_dto.Keyring, error) {
	var raw note_dto.Keyring
	if len(data) > 16384 {
		return raw, note_domain.ErrUnavailable
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&raw) != nil || len(raw.Keys) == 0 || len(raw.Keys) > 16 {
		return raw, note_domain.ErrUnavailable
	}
	var trailing any
	if decoder.Decode(&trailing) != io.EOF {
		return raw, note_domain.ErrUnavailable
	}
	return raw, nil
}

func newKeyring(raw note_dto.Keyring) (*keyring, error) {
	ring := &keyring{active: raw.Active, ciphers: map[string]cipher.AEAD{}}
	for id, encoded := range raw.Keys {
		if !regexp.MustCompile("^[a-zA-Z0-9-]{1,64}$").MatchString(id) {
			return nil, note_domain.ErrUnavailable
		}
		key, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil || len(key) != 32 || base64.StdEncoding.EncodeToString(key) != encoded {
			return nil, note_domain.ErrUnavailable
		}
		block, err := aes.NewCipher(key)
		if err != nil {
			return nil, note_domain.ErrUnavailable
		}
		aead, err := cipher.NewGCM(block)
		if err != nil {
			return nil, note_domain.ErrUnavailable
		}
		ring.ciphers[id] = aead
	}
	if ring.ciphers[ring.active] == nil {
		return nil, note_domain.ErrUnavailable
	}
	return ring, nil
}

func aad(user, note int64) []byte { return []byte(fmt.Sprintf("omw-note:v1:%d:%d", user, note)) }

func (k *keyring) encrypt(user, note int64, plain string) ([]byte, string, error) {
	if k == nil {
		return nil, "", note_domain.ErrUnavailable
	}
	aead := k.ciphers[k.active]
	prefix := make([]byte, 1+aead.NonceSize())
	prefix[0] = 1
	if _, err := rand.Read(prefix[1:]); err != nil {
		return nil, "", note_domain.ErrUnavailable
	}
	return aead.Seal(prefix, prefix[1:], []byte(plain), aad(user, note)), k.active, nil
}

func (k *keyring) decrypt(user, note int64, keyID string, encrypted []byte) (string, error) {
	if k == nil {
		return "", note_domain.ErrUnavailable
	}
	aead := k.ciphers[keyID]
	if aead == nil || len(encrypted) < 1+aead.NonceSize()+aead.Overhead() || encrypted[0] != 1 {
		return "", note_domain.ErrUnavailable
	}
	plain, err := aead.Open(nil, encrypted[1:1+aead.NonceSize()], encrypted[1+aead.NonceSize():], aad(user, note))
	if err != nil {
		return "", note_domain.ErrUnavailable
	}
	return string(plain), nil
}
