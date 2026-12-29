package assets

import (
	"context"
	"errors"

	asset_domain "github.com/devin/oh-my-workbench-assets/api/internal/domain/assets"
	s3_dto "github.com/devin/oh-my-workbench-assets/api/internal/domain/dto/s3"
	"github.com/devin/oh-my-workbench-assets/api/internal/repository"
	s3_service "github.com/devin/oh-my-workbench-assets/api/internal/service/s3"
)

func (s *Service) storageConfig(c repository.AssetConnection) (s3_dto.Config, error) {
	access, secret, err := s.credentials(c)
	return s3_dto.Config{Endpoint: c.Endpoint, Region: c.Region, Bucket: c.Bucket, AddressingStyle: c.AddressingStyle, AccessKey: access, SecretKey: secret}, err
}

func (s *Service) storage(ctx context.Context, c repository.AssetConnection) (*s3_service.Client, error) {
	endpoint, err := s3_service.EndpointURL(c.Endpoint)
	if err != nil || !s3_service.ValidEndpoint(endpoint) {
		return nil, asset_domain.ErrEndpoint
	}
	config, err := s.storageConfig(c)
	if err != nil {
		return nil, err
	}
	client, err := s.objects.Client(ctx, c.UserID, config)
	return client, storageError(err)
}

func storageError(err error) error {
	var stage *s3_service.StageError
	if errors.As(err, &stage) {
		return connectionCheckError(stage.Stage, storageError(stage.Err))
	}
	switch {
	case errors.Is(err, s3_service.ErrEndpoint):
		return asset_domain.ErrEndpoint
	case errors.Is(err, s3_service.ErrConflict):
		return asset_domain.ErrConflict
	case errors.Is(err, s3_service.ErrInvalid):
		return asset_domain.ErrInvalid
	case errors.Is(err, s3_service.ErrNotFound):
		return asset_domain.ErrNotFound
	default:
		return err
	}
}
