package chat

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/service/agent/mapping"
)

var (
	planStepLine = regexp.MustCompile(`(?i)^(?:第\s*[1-9][0-9]*\s*步\s*[:：、.．-]?\s*|step\s+[1-9][0-9]*(?:\s*[:：.．-]\s*|\s+)|[1-9][0-9]*[.)、]\s+)(.+)$`)
	planStepRow  = regexp.MustCompile(`^\|\s*[1-9][0-9]*\s*\|\s*([^|]+)`)
)

// planStepsFromMarkdown 读取已批准的步骤标题，兼容有序列表和旧计划的「第 N 步」格式。
func planStepsFromMarkdown(markdown string) []string {
	var steps, outside []string
	var section int
	var fence string
	for _, line := range strings.Split(markdown, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "```") || strings.HasPrefix(line, "~~~") {
			marker := line[:3]
			if fence == marker {
				fence = ""
			} else if fence == "" {
				fence = marker
			}
			continue
		}
		if fence != "" {
			continue
		}
		head := strings.TrimLeft(line, "#")
		level := len(line) - len(head)
		if level > 0 && strings.HasPrefix(head, " ") {
			if section > 0 && level <= section {
				break
			}
			lower := strings.ToLower(head)
			if strings.Contains(lower, "执行步骤") || strings.Contains(lower, "实施步骤") ||
				strings.Contains(lower, "execution steps") || strings.Contains(lower, "implementation steps") {
				section = level
				continue
			}
			line = strings.TrimSpace(head)
		}
		line = strings.Trim(line, "*_ ")
		step := planStepLine.FindStringSubmatch(line)
		if step == nil && section > 0 {
			step = planStepRow.FindStringSubmatch(line)
		}
		if step == nil {
			continue
		}
		title := []rune(strings.Trim(strings.ReplaceAll(step[1], "**", ""), "*_ "))
		if len(title) == 0 {
			continue
		}
		if len(title) > 200 {
			title = title[:200]
		}
		if section > 0 && len(steps) < 30 {
			steps = append(steps, string(title))
		} else if section == 0 && len(outside) < 30 {
			outside = append(outside, string(title))
		}
	}
	if section == 0 {
		return outside
	}
	return steps
}

// validPlanStepStatus 只接收工具实际报告的状态。
func validPlanStepStatus(status string) bool {
	return status == "in_progress" || status == "completed" || status == "failed"
}

// isReadyPlan 判定已提交的 Run 是否产出了完整、可供确认的计划。
func isReadyPlan(run repository.AgentRun) (bool, error) {
	if run.Status != agent_domain.RunStatusCompleted {
		return false, nil
	}
	var result storedRunResult
	err := json.Unmarshal(run.Result, &result)
	return result.PlanReady, err
}

// planForAction 校验计划属于当前会话且仍是最新回复。调用方持有会话锁，避免重复执行或确认旧计划。
func planForAction(ctx context.Context, tx *repository.Store, session repository.AgentSession, runID int64) (repository.AgentMessage, string, error) {
	run, err := tx.AgentRun.Get(ctx, runID)
	if errors.Is(err, agent_domain.ErrNotFound) || (err == nil && run.SessionID != session.ID) {
		return repository.AgentMessage{}, "", agent_domain.ErrPlanUnavailable
	}
	if err != nil {
		return repository.AgentMessage{}, "", err
	}
	ready, err := isReadyPlan(run)
	if err != nil {
		return repository.AgentMessage{}, "", err
	}
	if !ready {
		return repository.AgentMessage{}, "", agent_domain.ErrPlanUnavailable
	}
	message, err := tx.AgentMessage.AssistantByRun(ctx, runID)
	if errors.Is(err, agent_domain.ErrNotFound) || (err == nil &&
		(message.SessionID != session.ID || message.MessageSeq != session.LastMessageSeq || message.Status != agent_domain.MessageStatusCompleted)) {
		return repository.AgentMessage{}, "", agent_domain.ErrPlanUnavailable
	}
	if err != nil {
		return repository.AgentMessage{}, "", err
	}
	text, err := mapping.AssistantFinalText(message.Content)
	if err != nil {
		return repository.AgentMessage{}, "", err
	}
	if strings.TrimSpace(text) == "" {
		return repository.AgentMessage{}, "", agent_domain.ErrPlanUnavailable
	}
	return message, text, nil
}
