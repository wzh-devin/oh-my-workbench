package password

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"errors"
)

// NewCipher 使用 AES-256-GCM 保护需要恢复原文的数据，密文格式兼容现有 nonce + 密文 + tag。
// Seal/Open 的 nonce 参数传 nil，随机 nonce 由标准库生成和读取。
func NewCipher(encodedKey string) (cipher.AEAD, error) {
	key, err := base64.StdEncoding.DecodeString(encodedKey)
	if err != nil || len(key) != 32 {
		return nil, errors.New("加密密钥必须为 Base64 编码的 32 字节值")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}
