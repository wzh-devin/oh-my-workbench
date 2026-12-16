package subapp

import (
	"context"
	"crypto/rand"
	"strconv"

	"github.com/golang-jwt/jwt/v5"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

type deploymentClaims struct {
	jwt.RegisteredClaims
	AppID        int64 `json:"app,string"`
	DeploymentID int64 `json:"dep,string"`
	Generation   int64 `json:"gen"`
}

// issueDeployment binds the token to a random launch identifier before Docker allocates its container ID.
func (s *Service) issueDeployment(d repository.SubAppDeployment) (token, launchID string, err error) {
	launchID = strconv.FormatInt(d.CredentialGeneration, 10) + "." + rand.Text()
	claims := deploymentClaims{RegisteredClaims: jwt.RegisteredClaims{
		Issuer: subapp_domain.DeploymentIssuer, Audience: jwt.ClaimStrings{subapp_domain.DeploymentAudience}, ID: launchID,
	}, AppID: d.AppID, DeploymentID: d.ID, Generation: d.CredentialGeneration}
	token, err = jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(s.deploymentKey)
	return token, launchID, err
}

// AuthenticateDeployment identifies an internal caller, without granting permissions. The isolated ingress
// must supply the actual source container ID independently of the token, HTTP headers and client input.
func (s *Service) AuthenticateDeployment(ctx context.Context, raw, sourceContainerID string) (appID, deploymentID int64, err error) {
	invalid := subapp_domain.ErrDeploymentCredential
	if s.deploymentKey == nil || s.runtime == nil || sourceContainerID == "" || len(raw) > 2048 {
		return 0, 0, invalid
	}
	var claims deploymentClaims
	_, err = jwt.ParseWithClaims(raw, &claims, func(*jwt.Token) (any, error) { return s.deploymentKey, nil },
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}), jwt.WithIssuer(subapp_domain.DeploymentIssuer), jwt.WithAudience(subapp_domain.DeploymentAudience), jwt.WithStrictDecoding())
	if err != nil || len(claims.Audience) != 1 || claims.ID == "" || claims.AppID <= 0 || claims.DeploymentID <= 0 || claims.Generation <= 0 {
		return 0, 0, invalid
	}
	// A pending exclusive switch must block new internal requests while old traffic drains.
	gate := s.requestGate(claims.AppID)
	if !gate.TryAcquire(1) {
		return 0, 0, invalid
	}
	defer gate.Release(1)
	// Check Docker before consulting the live pointer. A crashed container may leave its last instance row behind.
	current, ok, err := s.runtime.Find(ctx, claims.DeploymentID)
	if err != nil {
		return 0, 0, err
	}
	if !ok || current.ID != sourceContainerID || current.AppID != claims.AppID || current.LaunchID != claims.ID {
		return 0, 0, invalid
	}
	if err := s.repo.SubApp.CheckDeploymentCaller(ctx, claims.AppID, claims.DeploymentID, claims.Generation, sourceContainerID); err != nil {
		return 0, 0, err
	}
	return claims.AppID, claims.DeploymentID, nil
}
