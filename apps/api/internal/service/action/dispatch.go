// Package action executes validated and approved operations with a durable replay barrier.
package action

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

// Dispatch binds a stable caller-supplied key to exactly one execution attempt. A crash after
// reservation leaves an unresolved record, never a reason to replay a possible write.
func Dispatch(ctx context.Context, repo *repository.Store, runID, appKey string, op appaction.Action, call appaction.Call, actor appaction.Actor) (appaction.Result, error) {
	if op.Binding.InstallationID == 0 {
		op.Binding.Contract = fmt.Sprintf("%x", sha256.Sum256([]byte(op.AppMode+"\x00"+string(op.Effect)+"\x00"+op.Schema)))
	}
	if err := repo.AppAction.Claim(ctx, runID, appKey, actor, op); err != nil {
		return appaction.Result{}, err
	}
	var result appaction.Result
	err := ctx.Err()
	started := err == nil
	if started {
		result, err = call.Execute(ctx, actor)
	}
	outcome := appaction.OutcomeSucceeded
	if err != nil {
		outcome = appaction.OutcomeFailed
		if errors.Is(err, appaction.ErrUnknown) || started && op.Effect != appaction.Read && (errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)) {
			outcome = appaction.OutcomeUnknown
			err = appaction.ErrUnknown
		}
	}
	save, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if saveErr := repo.AppAction.Finish(save, actor.RequestID, outcome); saveErr != nil {
		slog.Error("failed to finalize application audit", "request", actor.RequestID, "error", saveErr)
		return appaction.Result{}, appaction.ErrUnknown
	}
	return result, err
}
