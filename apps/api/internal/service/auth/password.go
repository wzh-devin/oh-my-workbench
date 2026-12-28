package auth

import (
	"context"
	"unicode/utf8"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	password_util "github.com/devin/oh-my-workbench/api/internal/shared/password"
)

// VerifyPassword 复用账号密码与现有限流，供敏感业务短期再验证。
func (s Service) VerifyPassword(ctx context.Context, id int64, current string) error {
	if n := utf8.RuneCountInString(current); n < 6 || n > 24 {
		return auth_domain.ErrPasswordInput
	}
	if err := s.repo.AuthSession.ReservePasswordAttempt(ctx, id); err != nil {
		return err
	}
	user, err := s.repo.User.GetByID(ctx, id)
	if err != nil {
		return err
	}
	if user.Status != auth_domain.UserStatusActive {
		return auth_domain.ErrUnauthorized
	}
	matches, err := password_util.Verify(current, user.Password)
	if err != nil {
		return err
	}
	if !matches {
		return auth_domain.ErrCurrentPassword
	}
	return nil
}

// Security combines platform password status and the linked third-party accounts.
func (s Service) Security(ctx context.Context, id int64) (auth_resp.SecurityStateResponse, error) {
	user, err := s.repo.User.GetByID(ctx, id)
	if err != nil {
		return auth_resp.SecurityStateResponse{}, err
	}
	identities, err := s.repo.User.Identities(ctx, id)
	if err != nil {
		return auth_resp.SecurityStateResponse{}, err
	}
	states := make(map[string]auth_resp.ProviderState)
	for name, p := range s.providers {
		states[name] = auth_resp.ProviderState{Configured: p.configured}
	}
	for _, identity := range identities {
		state := states[identity.Provider]
		state.Account = identity.Label
		states[identity.Provider] = state
	}
	return auth_resp.SecurityStateResponse{PasswordSet: user.Password != "", Providers: states}, nil
}

// ChangePassword 先准备未来版本的会话，再提交密码；Redis 故障不会造成改密成功却报失败。
func (s Service) ChangePassword(ctx context.Context, id int64, current, next string) (string, error) {
	if n := utf8.RuneCountInString(current); n < 6 || n > 24 {
		return "", auth_domain.ErrPasswordInput
	}
	if n := utf8.RuneCountInString(next); n < 6 || n > 24 {
		return "", auth_domain.ErrPasswordInput
	}
	if err := s.repo.AuthSession.ReservePasswordAttempt(ctx, id); err != nil {
		return "", err
	}
	user, err := s.repo.User.GetByID(ctx, id)
	if err != nil {
		return "", err
	}
	if user.Status != auth_domain.UserStatusActive {
		return "", auth_domain.ErrUnauthorized
	}
	matches, err := password_util.Verify(current, user.Password)
	if err != nil {
		return "", err
	}
	if !matches {
		return "", auth_domain.ErrCurrentPassword
	}
	if current == next {
		return "", auth_domain.ErrPasswordUnchanged
	}
	hash, err := password_util.Hash(next)
	if err != nil {
		return "", err
	}
	updated := user
	updated.Password = hash
	updated.SessionVersion++
	value, err := s.issueSession(ctx, updated)
	if err != nil {
		return "", err
	}
	if err := s.repo.User.ChangePassword(ctx, user, hash); err != nil {
		_ = s.repo.AuthSession.DeleteSession(ctx, value)
		return "", err
	}
	return value, nil
}
