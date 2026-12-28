package workbench

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strconv"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	req "github.com/devin/oh-my-workbench/api/internal/domain/req/workbench"
	resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/workbench"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/workbench"
	"github.com/devin/oh-my-workbench/api/internal/service/action"
)

// Workbench defines the dashboard protocol. Providers choose their own operation and scope names.
const (
	mailActivity    = "mail.activity"
	assetActivity   = "assets.activity"
	taskSummaryMode = "tasks.summary"
	taskActivity    = "tasks.activity"
	taskCreate      = "tasks.create"
	taskDone        = "tasks.complete"
)

// operation requires a single authorized catalog provider for each capability family.
func (s *Service) operation(mode string, effect appaction.Effect) (appaction.App, appaction.Action, bool) {
	var provider appaction.App
	var selected appaction.Action
	for _, app := range s.published() {
		if app.CatalogKey == "" {
			continue
		}
		for _, op := range app.Actions {
			if mode == mailActivity || mode == assetActivity {
				if op.Binding.Capability != mode {
					continue
				}
			} else {
				switch op.Binding.Capability {
				case taskSummaryMode, taskActivity, taskCreate, taskDone:
				default:
					continue
				}
			}
			// Never combine records from one provider with commands sent to another.
			if provider.ID != "" && provider.ID != app.ID {
				return appaction.App{}, appaction.Action{}, false
			}
			provider = app
			if op.Binding.Capability == mode && op.Effect == effect {
				selected = op
			}
		}
	}
	return provider, selected, selected.Binding.Capability != ""
}

// invoke applies the same lifecycle, schema, audit and replay barrier used by Agent calls.
func (s *Service) invoke(ctx context.Context, userID int64, in req.TaskCommandRequest, effect appaction.Effect) (json.RawMessage, url.Values, error) {
	app, op, ok := s.operation(in.Mode, effect)
	if !ok || effect != appaction.Read && (op.Binding.InstallationID != in.Installation || op.Binding.DeploymentID != in.Deployment) {
		return nil, nil, appaction.ErrConflict
	}
	ctx, release := app.Lifetime().Begin(ctx)
	if release == nil {
		return nil, nil, appaction.ErrConflict
	}
	defer release()
	call, err := op.Bind(string(in.Input))
	if err != nil {
		return nil, nil, err
	}
	key := sha256.Sum256([]byte(fmt.Sprintf("workbench\x00%d\x00%s", userID, in.RequestID)))
	result, err := action.Dispatch(ctx, s.repo, "", app.ID, op, call, appaction.Actor{UserID: userID, RequestID: fmt.Sprintf("%x", key), Workbench: true})
	if err != nil {
		// The dashboard can still serve other sources. Keep transport failures observable without logging payloads.
		if effect == appaction.Read && !errors.Is(err, context.Canceled) {
			slog.Warn("application projection unavailable", "mode", in.Mode, "deployment", op.Binding.DeploymentID, "error", err)
		}
		return nil, nil, err
	}
	raw, ok := result.Data.(json.RawMessage)
	if !ok {
		return nil, nil, appaction.ErrUnknown
	}
	return raw, url.Values{"app": {app.CatalogKey}, "installation": {fmt.Sprint(op.Binding.InstallationID)}}, nil
}

// TaskCommand limits direct user actions to creating a task and toggling its completion.
func (s *Service) TaskCommand(ctx context.Context, userID int64, in req.TaskCommandRequest) (json.RawMessage, error) {
	if in.Mode != taskCreate && in.Mode != taskDone {
		return nil, domain.ErrInvalid
	}
	raw, _, err := s.invoke(ctx, userID, in, appaction.Write)
	return raw, err
}

// taskSummary preserves other statistics when the external provider is offline.
func (s *Service) taskSummary(ctx context.Context, userID int64, stats *resp.StatisticsResponse) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	raw, _, err := s.invoke(ctx, userID, req.TaskCommandRequest{RequestID: rand.Text(), Mode: taskSummaryMode, Input: json.RawMessage("{}")}, appaction.Read)
	if err != nil {
		return
	}
	var summary resp.TodoStatsResponse
	if json.Unmarshal(raw, &summary) != nil || summary.Daily == nil || summary.Tasks == nil || summary.Lists == nil || summary.Total < summary.Pending || summary.Pending < 0 {
		slog.Warn("invalid tasks summary")
		return
	}
	summary.Available = true
	stats.Todos = summary
}

type taskEvent struct {
	ID      string     `json:"id"`
	Version int        `json:"version"`
	Title   string     `json:"title"`
	Source  string     `json:"source"`
	Done    bool       `json:"done"`
	Created time.Time  `json:"created"`
	Due     string     `json:"due"`
	Overdue bool       `json:"overdue"`
	Notify  *time.Time `json:"notify"`
	Href    string     `json:"href"`
}

// activity sends bounded, typed rows to the local merge query. Links never come from app data.
func (s *Service) activity(ctx context.Context, userID int64, enabled bool) []byte {
	empty := []byte("[]")
	if !enabled {
		return empty
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	raw, target, err := s.invoke(ctx, userID, req.TaskCommandRequest{RequestID: rand.Text(), Mode: taskActivity, Input: json.RawMessage("{}")}, appaction.Read)
	if err != nil {
		return empty
	}
	var events []taskEvent
	if json.Unmarshal(raw, &events) != nil || events == nil || len(events) > 200 {
		slog.Warn("invalid task event list")
		return empty
	}
	for i, item := range events {
		n, err := strconv.ParseInt(item.ID, 10, 64)
		if err != nil || n <= 0 || item.Version <= 0 || item.Created.IsZero() {
			slog.Warn("invalid task event", "index", i)
			return empty
		}
		target.Set("return", "/?task="+item.ID)
		events[i].Href = "/apps/open?" + target.Encode()
	}
	data, err := json.Marshal(events)
	if err != nil {
		slog.Warn("failed to encode task events", "error", err)
		return empty
	}
	return data
}
