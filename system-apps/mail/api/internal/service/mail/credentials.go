package mail

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"fmt"

	mail_domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	"github.com/devin/oh-my-workbench-mail/api/internal/repository"
)

type credentialCipher struct{ aead cipher.AEAD }

func newCredentialCipher(encoded string) (*credentialCipher, error) {
	if encoded == "" {
		return nil, nil
	}
	key, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(key) != 32 {
		return nil, fmt.Errorf("邮箱凭证密钥无效，请恢复系统配置")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	return &credentialCipher{aead: aead}, err
}

// seal binds encrypted data to its account or workspace purpose.
func (c *credentialCipher) seal(binding string, plaintext []byte) []byte {
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		panic(err)
	}
	return c.aead.Seal(nonce, nonce, plaintext, []byte(binding))
}

// open rejects missing keys and unauthenticated ciphertext without exposing plaintext.
func (c *credentialCipher) open(binding string, ciphertext []byte) ([]byte, error) {
	if c == nil {
		return nil, mail_domain.ErrDisabled
	}
	n := c.aead.NonceSize()
	if len(ciphertext) < n {
		return nil, mail_domain.ErrUnavailable
	}
	value, err := c.aead.Open(nil, ciphertext[:n], ciphertext[n:], []byte(binding))
	if err != nil {
		return nil, mail_domain.ErrUnavailable
	}
	return value, nil
}

// decrypt keeps the original decimal account ID binding for existing credentials.
func (c *credentialCipher) decrypt(account repository.MailAccount) (string, error) {
	value, err := c.open(fmt.Sprint(account.ID), account.CredentialCiphertext)
	return string(value), err
}
