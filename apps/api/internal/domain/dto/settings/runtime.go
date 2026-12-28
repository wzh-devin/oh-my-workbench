package settings

type RuntimeSettings struct {
	JWTSecret               string `json:"jwtSecret"`
	CredentialEncryptionKey string `json:"credentialEncryptionKey"`
}
