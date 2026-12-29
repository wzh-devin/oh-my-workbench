package auth

import (
	"bytes"
	"context"
	"image/jpeg"
	"strings"

	auth_domain "github.com/devin/oh-my-workbench/api/internal/domain/auth"
	auth_req "github.com/devin/oh-my-workbench/api/internal/domain/req/auth"
	auth_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/auth"
)

// Me supplements the authenticated session without putting avatar data in Redis or application requests.
func (s Service) Me(ctx context.Context, session auth_resp.SessionResponse) (auth_resp.SessionResponse, error) {
	profile, err := s.repo.User.Profile(ctx, session.User.ID)
	session.User.Profile = profile
	return session, err
}

// SaveProfile accepts a bounded square JPEG and removes metadata before storage.
func (s Service) SaveProfile(ctx context.Context, user auth_resp.UserResponse, profile auth_req.ProfileRequest) (auth_resp.UserResponse, error) {
	profile.Name = strings.TrimSpace(profile.Name)
	if profile.Name == "" || strings.ContainsRune(profile.Name, 0) {
		return user, auth_domain.ErrInput
	}
	if len(profile.Avatar) > 0 {
		// Check dimensions before decoding to bound memory even for a tiny compressed payload.
		cfg, err := jpeg.DecodeConfig(bytes.NewReader(profile.Avatar))
		if err != nil || cfg.Width != cfg.Height || cfg.Width > 256 {
			return user, auth_domain.ErrInput
		}
		img, err := jpeg.Decode(bytes.NewReader(profile.Avatar))
		if err != nil {
			return user, auth_domain.ErrInput
		}
		var clean bytes.Buffer
		if err := jpeg.Encode(&clean, img, &jpeg.Options{Quality: 90}); err != nil {
			return user, err
		}
		profile.Avatar = clean.Bytes()
	}
	saved, err := s.repo.User.SaveProfile(ctx, user.ID, profile)
	if err != nil {
		return user, err
	}
	user.DisplayName = profile.Name
	user.Email = profile.Email
	user.Profile = saved
	return user, nil
}
