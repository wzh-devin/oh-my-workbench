package repository

import (
	"context"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
)

type AppActionRepository struct{ *Store }

// Claim reserves a logical call before invoking its handler, including across process restarts.
func (r *AppActionRepository) Claim(ctx context.Context, runID, appKey string, actor appaction.Actor, action appaction.Action) error {
	b := action.Binding
	row := r.db.WithContext(ctx).Exec(`INSERT INTO omw_app_action_call
 (request_id,run_id,user_id,caller_id,app_key,installation_id,deployment_id,mode,effect,contract,outcome,started_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,now()) ON CONFLICT (request_id) DO NOTHING`,
		actor.RequestID, runID, actor.UserID, actor.CallerID, appKey, b.InstallationID, b.DeploymentID, action.AppMode, action.Effect, b.Contract, appaction.OutcomeStarted)
	if row.Error != nil {
		return row.Error
	}
	if row.RowsAffected != 1 {
		return appaction.ErrReplay
	}
	return nil
}

// Finish records a terminal observation without ever reopening the dispatch slot.
func (r *AppActionRepository) Finish(ctx context.Context, id, outcome string) error {
	row := r.db.WithContext(ctx).Exec("UPDATE omw_app_action_call SET outcome=?, finished_at=now() WHERE request_id=? AND outcome=?", outcome, id, appaction.OutcomeStarted)
	if row.Error != nil {
		return row.Error
	}
	if row.RowsAffected != 1 {
		return appaction.ErrConflict
	}
	return nil
}
