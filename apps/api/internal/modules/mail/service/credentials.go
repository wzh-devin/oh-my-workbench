package service

import (
	"crypto/cipher"
	"fmt"

	maildomain "github.com/devin/oh-my-workbench/api/internal/modules/mail/domain"
	passwordutil "github.com/devin/oh-my-workbench/api/internal/shared/password"
)

// 邮箱授权凭证的加密与账号绑定，密钥独立于登录会话。
// credentialCipher keeps mailbox secrets separate from session-signing keys.
type credentialCipher struct{ aead cipher.AEAD }

func newCredentialCipher(encoded string) (*credentialCipher, error) {
	if encoded == "" {
		return nil, nil
	}
	aead, err := passwordutil.NewCipher(encoded)
	if err != nil {
		return nil, fmt.Errorf("邮箱凭证密钥无效，请恢复系统配置")
	}
	return &credentialCipher{aead: aead}, nil
}

func (c *credentialCipher) encrypt(accountID int64, secret string) []byte {
	return c.aead.Seal(nil, nil, []byte(secret), []byte(fmt.Sprint(accountID)))
}

func (c *credentialCipher) decrypt(account maildomain.Account) (string, error) {
	if c == nil {
		return "", maildomain.ErrDisabled
	}
	value, err := c.aead.Open(nil, nil, account.CredentialCiphertext, []byte(fmt.Sprint(account.ID)))
	if err != nil {
		return "", maildomain.ErrUnavailable
	}
	return string(value), nil
}
