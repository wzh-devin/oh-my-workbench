package subapp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	subapp_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/subapp"
	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	"github.com/devin/oh-my-workbench/api/internal/repository"
)

// Logs reads only the published instance and never wakes a sleeping service.
func (s *Service) Logs(ctx context.Context, id int64) (subapp_resp.RuntimeLogsResponse, error) {
	out := subapp_resp.RuntimeLogsResponse{Lines: []subapp_domain.LogLine{}}
	rows, err := s.repo.SubApp.Live(ctx, id)
	if err != nil {
		return out, err
	}
	if len(rows) == 0 {
		if _, err := s.repo.SubApp.App(ctx, id); err != nil {
			return out, err
		}
		out.Notice = "应用尚未部署"
		return out, nil
	}
	live := rows[0]
	out.DeploymentID = live.Deployment.ID
	s.publication.Lock()
	route := s.active[id]
	s.publication.Unlock()
	switch {
	case live.Release.ImageDigest == "":
		out.Notice = "静态应用仅提供平台记录"
	case live.App.Stopped:
		out.Notice = "应用已停用，暂无实时输出"
	case route.Wake:
		out.Notice = "应用休眠中，暂无实时输出"
	case s.deployments == nil || route.InstanceID == "" || route.DeploymentID != live.Deployment.ID:
		out.Notice = "暂无可读取日志的运行实例"
	}
	if out.Notice != "" {
		return out, nil
	}

	tail, err := s.instanceLogs(ctx, live, route.InstanceID)
	if err != nil {
		return out, err
	}
	if tail.Disabled {
		out.Notice = "当前实例未启用日志采集，重新部署后可查看新日志"
	}
	out.Lines = append(out.Lines, tail.Lines...)
	return out, nil
}

// instanceLogs binds output to the exact generation and sanitizes complete lines before any truncation or storage.
func (s *Service) instanceLogs(ctx context.Context, live repository.SubAppLive, container string) (*subapp_domain.LogTail, error) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	result, err := s.deployments.Do(ctx, protocol.Command[protocol.AppSpec]{Operation: protocol.Logs, Ref: protocol.Ref{Binding: binding(live), Container: container}})
	if err != nil {
		return nil, err
	}
	tail := result.Logs
	if tail == nil {
		return nil, errors.New("missing application log response")
	}
	secrets, err := s.openSecrets(live.Config)
	if err != nil {
		return nil, err
	}
	sanitize := logging.LogSanitizer(secrets)
	for i, line := range tail.Lines {
		// PostgreSQL jsonb rejects a NUL even when it is escaped in the JSON document.
		tail.Lines[i].Message = strings.ReplaceAll(sanitize(line.Message), "\x00", "�")
	}
	return tail, nil
}

// captureFailure saves a bounded tail before reconciliation removes the candidate. Logging must never block rollback.
func (s *Service) captureFailure(ctx context.Context, live repository.SubAppLive, container string, step *subapp_resp.DeploymentStepResponse) {
	var targets []string
	var details []string
	if err := json.Unmarshal(live.Config.Egress, &targets); err != nil {
		details = append(details, "无法解析部署网络配置")
	} else if len(targets) > 0 {
		details = append(details, "网络目标 · "+strings.Join(targets, "、"))
	}
	defer func() { step.Detail = strings.Join(details, "\n") }()
	if container == "" {
		if live.Release.ImageDigest != "" {
			details = append(details, "尚未取得候选容器，暂无控制台输出")
		}
		return
	}
	tail, err := s.instanceLogs(ctx, live, container)
	if err != nil {
		details = append(details, "无法读取候选容器日志，请检查部署执行器与 Docker 日志驱动")
		return
	}
	if tail.ExitCode != nil {
		details = append(details, fmt.Sprintf("容器已退出 · 退出码 %d", *tail.ExitCode))
		if tail.OOMKilled {
			details = append(details, "内存不足，进程被终止。请检查内存上限与应用启动时的内存占用")
		}
	}
	switch {
	case tail.Disabled:
		details = append(details, "容器未启用日志采集")
	case len(tail.Lines) == 0:
		details = append(details, "采集时尚无控制台输出，请检查启动命令和应用日志配置")
	default:
		step.Console = deploymentTail(tail.Lines)
		details = append(details, fmt.Sprintf("已保留最后 %d 条控制台输出（最多 60 条，16 KiB）", len(step.Console)))
	}
}

// deploymentTail keeps recent complete lines, shortening only a single oversized final record on a UTF-8 boundary.
func deploymentTail(lines []subapp_domain.LogLine) []subapp_domain.LogLine {
	const maxLines, maxBytes = 60, 16 << 10
	start, remaining := len(lines), maxBytes
	for start > 0 && len(lines)-start < maxLines {
		line := &lines[start-1]
		if len(line.Message) > remaining {
			if start == len(lines) {
				cut := len(line.Message) - remaining + len("…")
				for !utf8.RuneStart(line.Message[cut]) {
					cut++
				}
				line.Message = "…" + line.Message[cut:]
				start--
			}
			break
		}
		remaining -= len(line.Message)
		start--
	}
	return lines[start:]
}
