package auth

import (
	"context"
	"crypto/rand"
	"errors"
	"strconv"
	"time"

	jwt "github.com/golang-jwt/jwt/v5"

	"github.com/devin/oh-my-workbench/api/internal/config"
	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	password_util "github.com/devin/oh-my-workbench/api/internal/shared/password"
	token_util "github.com/devin/oh-my-workbench/api/internal/shared/token"
)

const dummyHash = "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"

type Service struct {
	providers  map[string]provider
	origin     string
	repo       *repository.Store
	signingKey string
}

// NewService configures the available login methods once per server.
func NewService(repository *repository.Store, signingKey string) *Service {
	cfg := config.Get()
	return &Service{repo: repository, signingKey: signingKey, providers: providers(cfg), origin: cfg.WorkbenchOrigin}
}

func (s Service) Initialized(ctx context.Context) (bool, error) {
	return s.repo.SystemInitialization.Initialized(ctx)
}

func (s Service) Login(ctx context.Context, username, plainPassword string) (auth_resp.UserResponse, string, error) {
	failures, err := s.repo.AuthSession.LoginFailures(ctx, username)
	if err != nil {
		return auth_resp.UserResponse{}, "", err
	}
	if failures >= 10 {
		return auth_resp.UserResponse{}, "", auth_domain.ErrRateLimited
	}
	user, err := s.repo.User.GetByUsername(ctx, username)
	if err != nil && !errors.Is(err, auth_domain.ErrCredentials) {
		return auth_resp.UserResponse{}, "", err
	}
	hash := user.Password
	if errors.Is(err, auth_domain.ErrCredentials) {
		hash = dummyHash
	}
	matches, err := password_util.Verify(plainPassword, hash)
	if err != nil {
		return auth_resp.UserResponse{}, "", err
	}
	if !matches || user.Status != auth_domain.UserStatusActive {
		if err := s.repo.AuthSession.RecordFailure(ctx, username); err != nil {
			return auth_resp.UserResponse{}, "", err
		}
		return auth_resp.UserResponse{}, "", auth_domain.ErrCredentials
	}
	value, err := s.issueSession(ctx, user)
	if err != nil {
		return auth_resp.UserResponse{}, "", err
	}
	if err = s.repo.User.RecordLogin(ctx, user.ID); err != nil {
		return auth_resp.UserResponse{}, "", err
	}
	if err = s.repo.AuthSession.ClearFailures(ctx, username); err != nil {
		return auth_resp.UserResponse{}, "", err
	}
	return repository.UserInfo(user), value, nil
}

func (s Service) Authenticate(ctx context.Context, value string) (auth_resp.SessionResponse, error) {
	claims, err := token_util.ParseToken(value, s.signingKey)
	if err != nil {
		return auth_resp.SessionResponse{}, auth_domain.ErrUnauthorized
	}
	id, err := strconv.ParseInt(claims.Subject, 10, 64)
	if err != nil || id <= 0 {
		return auth_resp.SessionResponse{}, auth_domain.ErrUnauthorized
	}
	info, err := s.repo.AuthSession.SessionUser(ctx, value)
	if err != nil {
		return auth_resp.SessionResponse{}, err
	}
	if info.ID != id {
		return auth_resp.SessionResponse{}, auth_domain.ErrUnauthorized
	}
	user, err := s.repo.User.GetByID(ctx, id)
	if err != nil {
		return auth_resp.SessionResponse{}, err
	}
	if user.Status != auth_domain.UserStatusActive || info.Version != user.SessionVersion {
		return auth_resp.SessionResponse{}, auth_domain.ErrUnauthorized
	}
	return auth_resp.SessionResponse{User: repository.UserInfo(user), ExpiresAt: claims.ExpiresAt.Unix()}, nil
}

func (s Service) Logout(ctx context.Context, value string) error {
	if _, err := token_util.ParseToken(value, s.signingKey); err != nil {
		return nil
	}
	return s.repo.AuthSession.DeleteSession(ctx, value)
}

func (s Service) InitSystemAdmin(ctx context.Context, username, plainPassword string) error {
	initialized, err := s.repo.SystemInitialization.Initialized(ctx)
	if err != nil {
		return err
	}
	if initialized {
		return auth_domain.ErrInitialized
	}
	hash, err := password_util.Hash(plainPassword)
	if err != nil {
		return err
	}
	return s.repo.User.SaveUser(ctx, username, hash)
}

// issueSession 的缓存绑定密码版本，密码变更不需要扫描或删除其他会话。
func (s Service) issueSession(ctx context.Context, user repository.User) (string, error) {
	now := time.Now()
	value, err := token_util.GenerateToken(jwt.MapClaims{"sub": strconv.FormatInt(user.ID, 10), "jti": rand.Text(), "iat": now.Unix(), "exp": now.Add(auth_domain.SessionDuration).Unix()}, s.signingKey)
	if err != nil {
		return "", err
	}
	if err := s.repo.AuthSession.SaveSession(ctx, value, user); err != nil {
		return "", err
	}
	return value, nil
}
