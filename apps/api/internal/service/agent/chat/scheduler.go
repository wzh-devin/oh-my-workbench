package chat

import (
	"context"
	"log/slog"
	"slices"
	"strconv"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

// DefaultRunConcurrency 是单进程同时执行的 Run 上限默认值，不代表已测得的容量结论。
const DefaultRunConcurrency = 4

// runJob 是已持久化 Run 的内存执行凭据。解密后的模型凭据与审批、沙箱回调只存在于内存，
// 因此进程重启后无法续跑，遗留 Run 统一由启动恢复收敛为 interrupted。
type runJob struct {
	sessionID   int64
	runID       int64
	assistantID int64
	input       agent_dto.RunInput
}

// runSlot 记录本进程接管的一个 Run：排队中或执行中。
type runSlot struct {
	job             runJob
	queued          bool
	cancelRequested bool
	stopApp         context.CancelFunc
}

// submit 将已提交数据库的 Run 放入 FIFO 队列，并在并发未满时立即启动。
// 调度器关闭后不再接收，该 Run 保持 pending，由下次启动恢复收敛。
func (e *runExecutor) submit(job runJob) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.closed {
		return
	}
	e.slots[job.runID] = &runSlot{job: job, queued: true}
	e.queue = append(e.queue, job.runID)
	e.dispatchLocked()
}

// dispatchLocked 在持有 mu 时按入队顺序启动 Run，直到达到并发上限。
func (e *runExecutor) dispatchLocked() {
	for !e.closed && e.running < e.limit && len(e.queue) > 0 {
		runID := e.queue[0]
		e.queue = e.queue[1:]
		slot := e.slots[runID]
		slot.queued = false
		e.running++
		e.wg.Add(1)
		// 取消工具等待不能关闭 Run 流，后者还需要接收 Runtime 终态。
		if invoke := slot.job.input.InvokeApp; invoke != nil {
			pending, stop := context.WithCancel(e.ctx)
			slot.stopApp = stop
			slot.job.input.InvokeApp = func(ctx context.Context, callID, appMode, args string) (string, string, error) {
				call, cancel := context.WithCancel(ctx)
				defer cancel()
				unlink := context.AfterFunc(pending, cancel)
				defer unlink()
				if err := pending.Err(); err != nil {
					return "", "", err
				}
				return invoke(call, callID, appMode, args)
			}
		}
		go func(job runJob) {
			defer e.release(job.runID)
			e.execute(e.ctx, job)
		}(slot.job)
	}
}

// release 在 Run 收敛后释放工具上下文和并发名额并调度后续任务。
func (e *runExecutor) release(runID int64) {
	e.mu.Lock()
	if stop := e.slots[runID].stopApp; stop != nil {
		stop()
	}
	delete(e.slots, runID)
	e.running--
	e.dispatchLocked()
	e.mu.Unlock()
	e.wg.Done()
}

// isRunning 判断指定 Run 是否由当前进程接管（排队或执行中），避免被遗留回收误杀。
func (e *runExecutor) isRunning(runID int64) bool {
	e.mu.Lock()
	_, ok := e.slots[runID]
	e.mu.Unlock()
	return ok
}

// requestCancel 处理本进程接管的 Run 的停止请求。排队中的 Run 直接出队并以 cancelled 收敛，
// 返回 handled=true；执行中的 Run 停止当前应用回调并登记取消意图，由调用方转发 Runtime，
// 并在 Runtime 晚于本次请求才注册时由 started 事件补发取消。
func (e *runExecutor) requestCancel(ctx context.Context, sessionID, runID int64) (handled bool, err error) {
	e.mu.Lock()
	slot, ok := e.slots[runID]
	if !ok {
		e.mu.Unlock()
		return false, nil
	}
	if !slot.queued {
		slot.cancelRequested = true
		if slot.stopApp != nil {
			slot.stopApp()
		}
		e.mu.Unlock()
		return false, nil
	}
	e.queue = slices.DeleteFunc(e.queue, func(id int64) bool { return id == runID })
	delete(e.slots, runID)
	e.mu.Unlock()

	acc := runAccumulator{status: agent_domain.RunStatusCancelled, planStepStates: make([]string, len(slot.job.input.PlanSteps))}
	return true, e.finishRun(ctx, sessionID, runID, slot.job.assistantID, acc)
}

// cancelRequested 返回执行中的 Run 是否已有尚未送达 Runtime 的停止请求。
func (e *runExecutor) cancelRequested(runID int64) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	slot, ok := e.slots[runID]
	return ok && slot.cancelRequested
}

// forwardCancel 在 Runtime 确认 started（已注册取消句柄）后补发此前登记的停止请求。
func (e *runExecutor) forwardCancel(runID int64) {
	if !e.cancelRequested(runID) {
		return
	}
	go func() {
		if _, err := e.runtime.CancelRun(context.WithoutCancel(e.ctx), strconv.FormatInt(runID, 10)); err != nil {
			slog.Warn("forward run cancel failed", "runId", runID, "error", err)
		}
	}()
}

// recoverRuns 在启动接收请求前把上一进程遗留的全部活动 Run 收敛为 interrupted。
// 单个 Run 收敛失败只记录日志，会话访问时的遗留回收仍会重试。
func (e *runExecutor) recoverRuns(ctx context.Context) error {
	runs, err := e.repository.AgentRun.ListActive(ctx)
	if err != nil {
		return err
	}
	for _, run := range runs {
		if err := e.interruptOrphan(ctx, run); err != nil {
			slog.Warn("recover orphaned run failed", "runId", run.ID, "sessionId", run.SessionID, "error", err)
		}
	}
	if len(runs) > 0 {
		slog.Info("recovered orphaned agent runs", "count", len(runs))
	}
	// Runs are terminal now; close spans a crashed process left running under them.
	spans, err := e.repository.AgentTrace.FinishOrphanSpans(ctx)
	if err != nil {
		slog.Warn("recover orphaned trace spans failed", "error", err)
	} else if spans > 0 {
		slog.Info("recovered orphaned trace spans", "count", spans)
	}
	return nil
}

// run 阻塞到 ctx 结束，随后停止调度，中止执行中的 Run 并等待它们写回终态。
// 排队中的 Run 保持 pending，由下次启动恢复收敛。
func (e *runExecutor) run(ctx context.Context) {
	<-ctx.Done()
	e.mu.Lock()
	e.closed = true
	e.mu.Unlock()
	e.stop()
	e.wg.Wait()
}

// newRunExecutor 创建带并发上限的进程内调度执行器；其生命周期独立于发起请求的 HTTP 连接。
func newRunExecutor(repos *repository.Store, runtime agent_dto.RunRuntime) *runExecutor {
	ctx, stop := context.WithCancel(context.Background())
	return &runExecutor{
		repository: repos,
		runtime:    runtime,
		hub:        newEventHub(),
		traces:     newTraceHub(),
		approvals:  newApprovalHub(),
		ctx:        ctx,
		stop:       stop,
		limit:      DefaultRunConcurrency,
		slots:      make(map[int64]*runSlot),
	}
}
