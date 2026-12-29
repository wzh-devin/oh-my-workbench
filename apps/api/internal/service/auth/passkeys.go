package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

type passkeyUser struct {
	id          []byte
	name        string
	credentials []webauthn.Credential
}

func (u passkeyUser) WebAuthnID() []byte { return u.id }

func (u passkeyUser) WebAuthnName() string { return u.name }

func (u passkeyUser) WebAuthnDisplayName() string { return u.name }

func (u passkeyUser) WebAuthnCredentials() []webauthn.Credential { return u.credentials }

type ceremony struct {
	Session webauthn.SessionData
	Origin  string
	Version int
}

// PasskeyOrigin verifies the browser's exact same-origin HTTPS origin. Forwarded hosts never widen the RP boundary.
func PasskeyOrigin(request *http.Request) (string, error) {
	raw := request.Header.Get("Origin")
	origin, err := url.Parse(raw)
	if err != nil || origin.User != nil || origin.Host == "" || !strings.EqualFold(origin.Host, request.Host) || origin.Path != "" || origin.RawQuery != "" || origin.Fragment != "" {
		return "", auth_domain.ErrInput
	}
	local := origin.Hostname() == "localhost" || origin.Hostname() == "127.0.0.1" || origin.Hostname() == "::1"
	if origin.Scheme != "https" && !(origin.Scheme == "http" && local) {
		return "", auth_domain.ErrInput
	}
	return origin.String(), nil
}

func passkeyEngine(origin string) (*webauthn.WebAuthn, error) {
	u, err := url.Parse(origin)
	if err != nil {
		return nil, err
	}
	return webauthn.New(&webauthn.Config{RPDisplayName: "个人工作台", RPID: u.Hostname(), RPOrigins: []string{origin},
		AuthenticatorSelection: protocol.AuthenticatorSelection{AuthenticatorAttachment: protocol.Platform, UserVerification: protocol.VerificationRequired, ResidentKey: protocol.ResidentKeyRequirementPreferred}})
}

func ceremonyKey(user int64, session, origin, kind string) string {
	hash := sha256.Sum256([]byte(strconv.FormatInt(user, 10) + ":" + session + ":" + origin + ":" + kind))
	return hex.EncodeToString(hash[:])
}

// PasskeyStatus reports registration for this exact host.
func (s *Service) PasskeyStatus(ctx context.Context, user int64, origin string) (bool, error) {
	u, _ := url.Parse(origin)
	record, err := s.repo.AccountPasskey.Passkey(ctx, user, u.Hostname())
	if errors.Is(err, auth_domain.ErrPasskeyMissing) {
		return false, nil
	}
	return err == nil && len(record.Credential) > 0, err
}

// BeginPasskey binds a credential challenge to a login and origin.
func (s *Service) BeginPasskey(ctx context.Context, user int64, session, origin, kind, password string) (any, error) {
	if session == "" {
		return nil, auth_domain.ErrInput
	}
	if err := s.repo.AccountCeremony.ReserveCeremony(ctx, strconv.FormatInt(user, 10)); err != nil {
		return nil, err
	}
	engine, err := passkeyEngine(origin)
	if err != nil {
		return nil, auth_domain.ErrInput
	}
	record, err := s.repo.AccountPasskey.Passkey(ctx, user, engine.Config.RPID)
	if err != nil && !errors.Is(err, auth_domain.ErrPasskeyMissing) {
		return nil, err
	}
	u := passkeyUser{id: record.UserHandle, name: "工作台账户"}
	if len(record.Credential) > 0 {
		var credential webauthn.Credential
		if json.Unmarshal(record.Credential, &credential) != nil {
			return nil, auth_domain.ErrInput
		}
		u.credentials = []webauthn.Credential{credential}
	}
	var options any
	var state *webauthn.SessionData
	if kind == auth_domain.PasskeyRegister {
		if err := s.VerifyPassword(ctx, user, password); err != nil {
			return nil, err
		}
		if len(u.id) == 0 {
			u.id = make([]byte, 32)
			if _, err = rand.Read(u.id); err != nil {
				return nil, err
			}
		}
		options, state, err = engine.BeginRegistration(u)
	} else if kind == auth_domain.PasskeyLogin {
		if len(u.credentials) == 0 {
			return nil, auth_domain.ErrPasskeyMissing
		}
		options, state, err = engine.BeginLogin(u, webauthn.WithUserVerification(protocol.VerificationRequired))
	} else {
		return nil, auth_domain.ErrInput
	}
	if err != nil {
		return nil, auth_domain.ErrInput
	}
	state.Expires = time.Now().UTC().Add(2 * time.Minute)
	raw, err := json.Marshal(ceremony{Session: *state, Origin: origin, Version: record.Version})
	if err != nil {
		return nil, err
	}
	if err = s.repo.AccountCeremony.PutCeremony(ctx, ceremonyKey(user, session, origin, kind), raw); err != nil {
		return nil, err
	}
	return options, nil
}

// FinishCeremony 消费挑战并校验签名、计数器与凭据版本，登录时更新计数器，注册时保存凭据。
func (s *Service) FinishCeremony(ctx context.Context, user int64, session, origin, kind string, request *http.Request) error {
	if session == "" {
		return auth_domain.ErrInput
	}
	raw, err := s.repo.AccountCeremony.TakeCeremony(ctx, ceremonyKey(user, session, origin, kind))
	if err != nil {
		return err
	}
	var state ceremony
	if json.Unmarshal(raw, &state) != nil || state.Origin != origin || time.Now().After(state.Session.Expires) {
		return auth_domain.ErrPasskeyExpired
	}
	engine, err := passkeyEngine(origin)
	if err != nil {
		return auth_domain.ErrInput
	}
	u := passkeyUser{id: state.Session.UserID, name: "工作台账户"}
	var credential *webauthn.Credential
	if kind == auth_domain.PasskeyRegister {
		credential, err = engine.FinishRegistration(u, state.Session, request)
	} else if kind == auth_domain.PasskeyLogin {
		record, e := s.repo.AccountPasskey.Passkey(ctx, user, engine.Config.RPID)
		if e != nil {
			return e
		}
		if record.Version != state.Version {
			return auth_domain.ErrPasskeyChanged
		}
		var stored webauthn.Credential
		if json.Unmarshal(record.Credential, &stored) != nil {
			return auth_domain.ErrInput
		}
		u.id = record.UserHandle
		u.credentials = []webauthn.Credential{stored}
		credential, err = engine.FinishLogin(u, state.Session, request)
	} else {
		return auth_domain.ErrInput
	}
	if err != nil || credential == nil || credential.Authenticator.CloneWarning {
		return auth_domain.ErrPasskeyVerification
	}
	encoded, err := json.Marshal(credential)
	if err != nil {
		return err
	}
	return s.repo.AccountPasskey.SavePasskey(ctx, repository.AccountPasskey{UserID: user, RPID: engine.Config.RPID, UserHandle: u.id, Credential: encoded}, state.Version)
}

// DeletePasskey requires the current account password before revocation.
func (s *Service) DeletePasskey(ctx context.Context, user int64, origin, password string) error {
	if err := s.VerifyPassword(ctx, user, password); err != nil {
		return err
	}
	u, _ := url.Parse(origin)
	return s.repo.AccountPasskey.DeletePasskey(ctx, user, u.Hostname())
}
