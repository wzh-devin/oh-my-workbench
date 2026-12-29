package subapp

import (
	"context"
	"maps"
	"net/netip"
	"slices"
	"time"

	resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/appgateway"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

// Reconcile re-establishes the listener after startup or route loss and retries interrupted handoffs.
func (s *Service) Reconcile(ctx context.Context, force bool) error {
	s.publication.Lock()
	defer s.publication.Unlock()
	if !force && s.ready {
		return s.sleepIdle(ctx)
	}
	s.ready = false
	return s.reconcile(ctx)
}

// reconcile treats PostgreSQL as authoritative. Never restart a writer until all tentative launches are gone.
func (s *Service) reconcile(ctx context.Context) error {
	pending, err := s.repo.SubApp.ExpiredDeployments(ctx, time.Now())
	if err != nil {
		return err
	}
	if len(s.active) == 0 {
		if _, err := s.replace(ctx, 0, nil); err != nil {
			return err
		}
	}
	for _, d := range pending {
		r, err := s.repo.SubApp.Release(ctx, d.AppID, d.ReleaseID)
		if err != nil {
			return err
		}
		if err := s.detach(ctx, repository.SubAppLive{App: repository.SubApp{ID: d.AppID}, Deployment: d, Release: r}); err != nil {
			return err
		}
	}
	installed, err := s.repo.SubApp.Live(ctx, 0)
	if err != nil {
		return err
	}
	plan := map[int64]appgateway.Deployment{}
	var routes []appgateway.Deployment
	for _, live := range installed {
		if live.App.Stopped {
			s.withdrawActions(live.App.ID)
			if err := s.detach(ctx, live); err != nil {
				return err
			}
			continue
		}
		d, err := s.prepare(ctx, live, nil, nil)
		if err != nil {
			return err
		}
		plan[live.App.ID] = d
		routes = append(routes, d)
	}
	if len(plan) > 0 || len(s.active) > 0 {
		if _, err := s.routes.Apply(ctx, routes, slices.Collect(maps.Values(s.active))); err != nil {
			return err
		}
		s.active = plan
	}
	for _, d := range pending {
		if err := s.finish(ctx, d, false); err != nil {
			return err
		}
		s.changed(d.AppID)
	}
	for _, live := range installed {
		if !live.App.Stopped {
			if err := s.publishActions(live); err != nil {
				return err
			}
		}
	}
	s.ready = true
	return nil
}

// setAdmission changes the public gate under the same lock that guards the live pointer.
func (s *Service) setAdmission(ctx context.Context, id int64, stopped bool) error {
	err := s.repo.SubApp.Write(ctx, func(tx *repository.Store) error {
		app, err := lockForDeployment(ctx, tx, id)
		if err != nil {
			return err
		}
		if app.CurrentDeploymentID == nil {
			return domain.ErrNotDeployed
		}
		if app.Stopped == stopped {
			return nil
		}
		message := "启用应用"
		if stopped {
			message = "停用应用"
			if err := tx.SubApp.RevokeDeployment(ctx, id, *app.CurrentDeploymentID); err != nil {
				return err
			}
		}
		app.Stopped = stopped
		if err := tx.SubApp.UpdateApp(ctx, &app); err != nil {
			return err
		}
		return addEvent(ctx, tx, id, domain.EventControl, domain.LevelInfo, message)
	})
	s.changed(id)
	return err
}

// stop revokes access first. Removal can then be retried without admitting further requests.
func (s *Service) stop(ctx context.Context, id int64, deleting bool) error {
	rows, err := s.repo.SubApp.Live(ctx, id)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		if deleting {
			return nil
		}
		return domain.ErrNotDeployed
	}
	if err := s.setAdmission(ctx, id, true); err != nil {
		s.ready = false
		return err
	}
	s.withdrawActions(id)
	if !s.ready {
		return domain.ErrComponentsPending
	}
	if err := s.detach(ctx, rows[0]); err != nil {
		s.ready = false
		return err
	}
	return nil
}

// SetStopped reopens access only after the original release passes the same proofs as a new deployment.
func (s *Service) SetStopped(ctx context.Context, id int64, stopped bool) (resp.AppDetailResponse, error) {
	operation := domain.ManageStart
	if stopped {
		operation = domain.ManageStop
	}
	if err := s.changeAdmission(ctx, id, operation, 0); err != nil {
		return resp.AppDetailResponse{}, err
	}
	// Get reads the published route and must acquire publication after the mutation releases it.
	return s.Get(ctx, id)
}

// changeAdmission serializes route and instance changes with other deployment operations.
func (s *Service) changeAdmission(ctx context.Context, id int64, operation string, version int) error {
	if !s.publication.TryLock() {
		return domain.ErrDraining
	}
	defer s.publication.Unlock()
	if version != 0 {
		app, err := s.repo.SubApp.App(ctx, id)
		if err != nil {
			return err
		}
		if app.Version != version {
			return domain.ErrConflict
		}
	}
	if operation == domain.ManageStop {
		return s.stop(ctx, id, false)
	}
	if !s.ready {
		return domain.ErrComponentsPending
	}
	if operation == domain.ManageRestart {
		// Reopen the same deployment under one publication lock even if the chat disconnects after stop.
		restart, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Minute)
		defer cancel()
		ctx = restart
		if err := s.stop(ctx, id, false); err != nil {
			return err
		}
	}
	rows, err := s.repo.SubApp.Live(ctx, id)
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return domain.ErrNotDeployed
	}
	if !rows[0].App.Stopped {
		return nil
	}
	d, err := s.prepare(ctx, rows[0], nil, nil)
	if err == nil {
		_, err = s.replace(ctx, id, &d)
	}
	if err == nil {
		err = s.setAdmission(ctx, id, false)
	}
	if err == nil {
		err = s.publishActions(rows[0])
	}
	if err != nil {
		s.ready = false
	}
	return err
}

// sleepIdle first diverts requests to the wake handler, then waits for independent drain evidence.
func (s *Service) sleepIdle(ctx context.Context) error {
	for id, d := range s.active {
		// Outgoing calls are not included in the proxy's inbound activity counters.
		if source := s.directory.apps[id]; source != nil && source.outgoing.Load() > 0 {
			continue
		}
		if !s.routes.Idle(d) {
			continue
		}
		rows, err := s.repo.SubApp.Live(ctx, id)
		if err != nil {
			return err
		}
		if len(rows) != 1 || rows[0].Deployment.ID != d.DeploymentID || rows[0].App.Stopped {
			return domain.ErrConflict
		}
		if !d.Wake {
			d.Wake = true
			_, err = s.replace(ctx, id, &d)
			return err
		}
		d.InstanceID, d.Endpoint, d.Access = "", netip.AddrPort{}, nil
		if _, err := s.replace(ctx, id, &d); err != nil {
			return err
		}
		if err := s.retire(ctx, rows[0]); err != nil {
			s.ready = false
			return err
		}
		return addEvent(ctx, s.repo, id, domain.EventControl, domain.LevelInfo, "服务空闲，实例已休眠")
	}
	return nil
}

// Wake coalesces concurrent cold starts and refuses a pin from an obsolete listener.
func (s *Service) Wake(ctx context.Context, id, dep int64) error {
	s.publication.Lock()
	defer s.publication.Unlock()
	return s.wakeLocked(ctx, id, dep)
}

// wakeLocked revalidates the selected deployment while serializing cold starts with publication.
func (s *Service) wakeLocked(ctx context.Context, id, dep int64) error {
	current := s.active[id]
	if !s.ready || current.DeploymentID != dep {
		return domain.ErrDraining
	}
	if !current.Wake {
		return nil
	}
	rows, err := s.repo.SubApp.Live(ctx, id)
	if err != nil {
		return err
	}
	if len(rows) != 1 || rows[0].App.Stopped || rows[0].Deployment.ID != dep {
		return domain.ErrDraining
	}
	d, err := s.prepare(ctx, rows[0], nil, nil)
	if err != nil {
		return err
	}
	if _, err = s.replace(ctx, id, &d); err != nil {
		s.ready = false
		return err
	}
	return addEvent(ctx, s.repo, id, domain.EventControl, domain.LevelInfo, "访问请求已唤醒服务")
}
