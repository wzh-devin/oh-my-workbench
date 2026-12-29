package assets

import (
	"context"

	asset_domain "github.com/devin/oh-my-workbench-assets/api/internal/domain/assets"
	asset_dto "github.com/devin/oh-my-workbench-assets/api/internal/domain/dto/assets"
	asset_req "github.com/devin/oh-my-workbench-assets/api/internal/domain/req/assets"
	"github.com/devin/oh-my-workbench-assets/api/internal/repository"
)

// Connections、Directories和Statistics保持独立读取职责。
func (s *Service) Connections(ctx context.Context, userID int64) ([]repository.AssetConnection, error) {
	return s.repo.AssetConnection.Connections(ctx, userID)
}

func (s *Service) Directories(ctx context.Context, userID int64) ([]repository.AssetEntry, error) {
	folders, err := s.repo.AssetEntry.Directories(ctx, userID)
	if err != nil {
		return nil, err
	}
	return folders, s.repo.AssetEntry.AttachLocks(ctx, userID, folders)
}

func (s *Service) Statistics(ctx context.Context, userID int64) (asset_dto.Statistics, error) {
	return s.repo.AssetEntry.Statistics(ctx, userID)
}

// DeleteViews validates the whole batch before entering its atomic write.
func (s *Service) DeleteViews(ctx context.Context, userID int64, items []asset_req.BatchItemRequest) error {
	if len(items) < 1 || len(items) > 100 {
		return asset_domain.ErrInvalid
	}
	seen := map[string]bool{}
	for _, item := range items {
		if _, e := asset_domain.ParseID(item.ID); e != nil || item.Version < 1 || seen[item.ID] {
			return asset_domain.ErrInvalid
		}
		seen[item.ID] = true
	}
	return s.repo.AssetView.DeleteViews(ctx, userID, items)
}
