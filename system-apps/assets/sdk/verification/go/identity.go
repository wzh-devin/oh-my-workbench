// Package verification authenticates workbench requests and verifies single-use browser proofs.
package verification

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"regexp"

	"github.com/golang-jwt/jwt/v5"
)

const (
	IdentityHeader = "X-Omw-Identity"
	Browser        = "browser"
	Agent          = "agent"
	Application    = "application"
	Workbench      = "workbench"
	proofVia       = "verification"
	issuer         = "omw-gateway"
)

var (
	ErrIdentity    = errors.New("invalid gateway identity")
	ErrPurpose     = errors.New("gateway identity cannot authorize this request")
	sessionPattern = regexp.MustCompile("^[0-9a-f]{64}$")
)

// Verifier uses the key set pinned at deployment, without outbound requests.
type Verifier struct {
	installation, deployment string
	keys                     map[string]ed25519.PublicKey
}

// Identity describes an authenticated browser request or private action.
type Identity struct {
	jwt.RegisteredClaims
	Workbench  string `json:"workbench"`
	Session    string `json:"sid"`
	Deployment string `json:"dep"`
	Via        string `json:"via"`
	Mode       string `json:"mode"`
	Caller     string `json:"caller"`
	verifier   *Verifier
}

// NewFromEnv loads the installation, deployment and public keys injected by the gateway.
func NewFromEnv() (*Verifier, error) {
	v := &Verifier{installation: os.Getenv("OMW_APP_ID"), deployment: os.Getenv("OMW_DEPLOYMENT_ID"), keys: map[string]ed25519.PublicKey{}}
	if v.installation == "" || v.deployment == "" {
		return nil, errors.New("missing OMW_APP_ID or OMW_DEPLOYMENT_ID")
	}
	var set struct {
		Keys []struct{ Kid, Kty, Crv, Alg, X string }
	}
	if err := json.Unmarshal([]byte(os.Getenv("OMW_IDENTITY_JWKS")), &set); err != nil || len(set.Keys) == 0 {
		return nil, errors.New("invalid OMW_IDENTITY_JWKS")
	}
	for _, key := range set.Keys {
		raw, err := base64.RawURLEncoding.DecodeString(key.X)
		if err != nil || key.Alg != jwt.SigningMethodEdDSA.Alg() || key.Kty != "OKP" || key.Crv != "Ed25519" || len(raw) != ed25519.PublicKeySize || key.Kid == "" || v.keys[key.Kid] != nil {
			return nil, errors.New("invalid verification key")
		}
		v.keys[key.Kid] = ed25519.PublicKey(raw)
	}
	return v, nil
}

// parse checks the signed deployment boundary before either purpose-specific check.
func (v *Verifier) parse(raw string) (*Identity, error) {
	who := &Identity{}
	_, err := jwt.ParseWithClaims(raw, who, func(t *jwt.Token) (any, error) {
		kid, _ := t.Header["kid"].(string)
		key, ok := v.keys[kid]
		if !ok {
			return nil, ErrIdentity
		}
		return key, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodEdDSA.Alg()}), jwt.WithIssuer(issuer), jwt.WithAudience(v.installation), jwt.WithExpirationRequired())
	if err != nil || who.Deployment != v.deployment || who.Subject == "" {
		return nil, ErrIdentity
	}
	return who, nil
}

// Authenticate accepts a browser token for an empty mode, or a private action token for the exact route mode.
func (v *Verifier) Authenticate(raw, mode string) (*Identity, error) {
	who, err := v.parse(raw)
	if err != nil {
		return nil, err
	}
	switch who.Via {
	case Browser:
		if mode != "" || !sessionPattern.MatchString(who.Session) || who.Workbench == "" {
			return nil, ErrPurpose
		}
		who.verifier = v
	case Agent, Application, Workbench:
		if mode == "" || who.Mode != mode || who.ID == "" {
			return nil, ErrPurpose
		}
		if who.Via == Application && (who.Caller == "" || who.Subject != "app:"+who.Caller) {
			return nil, ErrPurpose
		}
	default:
		// In particular, a verification proof is never a request identity.
		return nil, ErrPurpose
	}
	return who, nil
}
