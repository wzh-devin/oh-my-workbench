package workbench

import (
	"context"
	"encoding/json"
	"slices"
	"unicode/utf8"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	workbench_req "github.com/devin/oh-my-workbench/api/internal/domain/req/workbench"
	workbench_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/workbench"
	workbench_domain "github.com/devin/oh-my-workbench/api/internal/domain/workbench"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

type Service struct {
	published func() []appaction.App
	repo      *repository.Store
}

// NewService resolves dashboard contributions at request time.
func NewService(repo *repository.Store, published func() []appaction.App) *Service {
	return &Service{repo: repo, published: published}
}

// Statistics summarizes active sources only.
func (s *Service) Statistics(ctx context.Context, userID int64) (workbench_resp.StatisticsResponse, error) {
	stats := s.contributions(ctx, userID, true, true).stats
	s.taskSummary(ctx, userID, &stats)
	return stats, nil
}

// Issues lists connection failures from authorized applications.
func (s *Service) Issues(ctx context.Context, userID int64) (workbench_resp.IssuesResponse, error) {
	return workbench_resp.IssuesResponse{Connections: s.contributions(ctx, userID, true, true).issues}, nil
}

// validPage bounds paging and search input before querying projections.
func validPage(in workbench_req.RecordPageRequest) bool {
	return in.PageNum >= 1 && in.PageNum <= 1000000 && in.PageSize >= 1 && in.PageSize <= 100 && utf8.RuneCountInString(in.Search) <= 200
}

// Records pages through records for enabled modules.
func (s *Service) Records(ctx context.Context, userID int64, in workbench_req.RecordPageRequest) (workbench_resp.RecordPageResponse, error) {
	if !validPage(in) || (in.Kind != "all" && in.Kind != "todo" && in.Kind != "mail" && in.Kind != "asset") {
		return workbench_resp.RecordPageResponse{}, workbench_domain.ErrInvalid
	}
	data := s.contributions(ctx, userID, in.Kind != "asset" && in.Kind != "todo", in.Kind != "mail" && in.Kind != "todo")
	records, err := json.Marshal(data.records)
	if err != nil {
		return workbench_resp.RecordPageResponse{}, err
	}
	sources := workbench_domain.Sources{Records: records}
	sources.Activity = s.activity(ctx, userID, in.Kind == "all" || in.Kind == "todo")
	return s.repo.Workbench.Records(ctx, sources, in)
}

// Notifications limits notification queries to enabled sources.
func (s *Service) Notifications(ctx context.Context, userID int64, in workbench_req.RecordPageRequest) (workbench_resp.NotificationPageResponse, error) {
	if !validPage(in) || len(in.ReadIDs) > 10000 || len(in.Kinds) > 3 {
		return workbench_resp.NotificationPageResponse{}, workbench_domain.ErrInvalid
	}
	for _, id := range in.ReadIDs {
		if len(id) > 200 {
			return workbench_resp.NotificationPageResponse{}, workbench_domain.ErrInvalid
		}
	}
	for _, kind := range in.Kinds {
		if kind != "todos" && kind != "mail" && kind != "connections" {
			return workbench_resp.NotificationPageResponse{}, workbench_domain.ErrInvalid
		}
	}
	if in.ReadIDs == nil {
		in.ReadIDs = []string{}
	}
	if len(in.Kinds) == 0 {
		return workbench_resp.NotificationPageResponse{Records: []workbench_resp.NotificationResponse{}}, nil
	}
	connections := slices.Contains(in.Kinds, "connections")
	data := s.contributions(ctx, userID, connections || slices.Contains(in.Kinds, "mail"), connections)
	notices, err := json.Marshal(data.notices)
	if err != nil {
		return workbench_resp.NotificationPageResponse{}, err
	}
	sources := workbench_domain.Sources{Notices: notices}
	sources.Activity = s.activity(ctx, userID, slices.Contains(in.Kinds, "todos"))
	return s.repo.Workbench.Notifications(ctx, userID, sources, in)
}

// ReadAll skips disabled notification channels.
func (s *Service) ReadAll(ctx context.Context, userID int64, in workbench_req.RecordPageRequest) error {
	if len(in.Kinds) > 3 {
		return workbench_domain.ErrInvalid
	}
	for _, kind := range in.Kinds {
		if kind != "todos" && kind != "mail" && kind != "connections" {
			return workbench_domain.ErrInvalid
		}
	}
	_, _, mail := s.operation(mailActivity, appaction.Read)
	_, _, assets := s.operation(assetActivity, appaction.Read)
	_, _, hasActivity := s.operation(taskActivity, appaction.Read)
	var active []string
	for _, kind := range in.Kinds {
		if kind == "todos" && hasActivity || kind == "mail" && mail || kind == "connections" && (mail || assets) {
			active = append(active, kind)
		}
	}
	if len(active) == 0 {
		return nil
	}
	return s.repo.Workbench.ReadAll(ctx, userID, active)
}
