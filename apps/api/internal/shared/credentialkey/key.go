package credentialkey

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
)

var ErrUnavailable = errors.New("凭据加解密不可用")

// Decode 校验数据库提供的凭证密钥；空值允许独立服务禁用凭证功能。
func Decode(encoded string) ([]byte, error) {
	if encoded == "" {
		return nil, nil
	}
	key, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(key) != 32 {
		return nil, fmt.Errorf("凭证加密密钥必须为 Base64 编码的 32 字节值")
	}
	return key, nil
}

func NewCipher(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// Encrypt 沿用已有凭据格式：nonce 前缀 + AES-GCM 密文；调用方提供原有 AAD。
func Encrypt(aead cipher.AEAD, plain, aad []byte) ([]byte, error) {
	if aead == nil {
		return nil, ErrUnavailable
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return aead.Seal(nonce, nonce, plain, aad), nil
}

func Decrypt(aead cipher.AEAD, encrypted, aad []byte) ([]byte, error) {
	if aead == nil || len(encrypted) < aead.NonceSize()+aead.Overhead() {
		return nil, ErrUnavailable
	}
	n := aead.NonceSize()
	return aead.Open(nil, encrypted[:n], encrypted[n:], aad)
}
