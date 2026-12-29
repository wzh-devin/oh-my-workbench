package assets

import (
	"encoding/json"
	"fmt"

	asset_domain "github.com/devin/oh-my-workbench-assets/api/internal/domain/assets"
	"github.com/devin/oh-my-workbench-assets/api/internal/repository"
	"github.com/devin/oh-my-workbench-assets/api/internal/shared/credentialkey"
)

// 存储凭证采用独立 AES-GCM 密钥，密文绑定用户和连接，API 不返回明文。
func (s *Service) encrypt(connection repository.AssetConnection, access, secret string) ([]byte, error) {
	if s.cipher == nil {
		return nil, asset_domain.ErrDisabled
	}
	plain, _ := json.Marshal([]string{access, secret})
	return credentialkey.Encrypt(s.cipher, plain, []byte(fmt.Sprintf("%d:%d", connection.UserID, connection.ID)))
}

func (s *Service) credentials(c repository.AssetConnection) (string, string, error) {
	if s.cipher == nil {
		return "", "", asset_domain.ErrDisabled
	}
	plain, err := credentialkey.Decrypt(s.cipher, c.CredentialCiphertext, []byte(fmt.Sprintf("%d:%d", c.UserID, c.ID)))
	var keys []string
	if err != nil || json.Unmarshal(plain, &keys) != nil || len(keys) != 2 {
		return "", "", asset_domain.ErrDisabled
	}
	return keys[0], keys[1], nil
}
