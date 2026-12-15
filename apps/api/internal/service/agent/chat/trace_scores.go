package chat

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	agent_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/idgen"
)

// traceSettings 是系统设置中保存的 Trace 成本告警阈值（USD），0 表示不告警。
type traceSettings struct {
	RunCostWarning   float64 `json:"runCostWarning"`
	DailyCostWarning float64 `json:"dailyCostWarning"`
}

// loadTraceSettings 读取成本告警阈值与版本；从未保存时返回零值与版本 0。
func loadTraceSettings(ctx context.Context, repos *repository.Store) (traceSettings, int, error) {
	record, err := repos.SystemSetting.Get(ctx, 0, agent_domain.TraceSettingsKey)
	if err != nil || record.ID == 0 {
		return traceSettings{}, 0, err
	}
	var settings traceSettings
	if err := json.Unmarshal(record.Value, &settings); err != nil {
		return traceSettings{}, 0, err
	}
	return settings, record.Version, nil
}

// GetTraceSettings 返回成本告警阈值。
func (s *Service) GetTraceSettings(ctx context.Context) (agent_resp.TraceSettingsResponse, error) {
	settings, version, err := loadTraceSettings(ctx, s.repository)
	return agent_resp.TraceSettingsResponse{
		RunCostWarning:   settings.RunCostWarning,
		DailyCostWarning: settings.DailyCostWarning,
		Version:          version,
	}, err
}

// SaveTraceSettings 以乐观版本保存成本告警阈值；新阈值只作用于之后结束的 Run。
func (s *Service) SaveTraceSettings(ctx context.Context, input agent_req.SaveTraceSettingsRequest) (agent_resp.TraceSettingsResponse, error) {
	value, err := json.Marshal(traceSettings{RunCostWarning: input.RunCostWarning, DailyCostWarning: input.DailyCostWarning})
	if err != nil {
		return agent_resp.TraceSettingsResponse{}, err
	}
	record, err := s.repository.SystemSetting.SaveSystemValue(ctx, agent_domain.TraceSettingsKey, value, input.Version)
	if err != nil {
		return agent_resp.TraceSettingsResponse{}, err
	}
	return agent_resp.TraceSettingsResponse{
		RunCostWarning:   input.RunCostWarning,
		DailyCostWarning: input.DailyCostWarning,
		Version:          record.Version,
	}, nil
}

// SaveTraceScore 写入用户对一次 Run 或其中一个步骤的评分；同一目标与评分名重复提交即修改。
func (s *Service) SaveTraceScore(ctx context.Context, input agent_req.SaveTraceScoreRequest) (agent_resp.TraceScoreResponse, error) {
	// The value range depends on the score name, which the DTO binding cannot express.
	switch input.Name {
	case agent_domain.TraceScoreUserFeedback:
		if input.Value != 0 && input.Value != 1 {
			return agent_resp.TraceScoreResponse{}, agent_domain.ErrInvalid
		}
	case agent_domain.TraceScoreQuality:
		if input.Value < 1 || input.Value > 5 || input.Value != float64(int(input.Value)) {
			return agent_resp.TraceScoreResponse{}, agent_domain.ErrInvalid
		}
	}
	run, err := s.repository.AgentRun.Get(ctx, input.RunID)
	if err != nil {
		return agent_resp.TraceScoreResponse{}, err
	}
	if input.SpanID != nil {
		ok, err := s.repository.AgentTrace.SpanInRun(ctx, *input.SpanID, run.ID)
		if err != nil {
			return agent_resp.TraceScoreResponse{}, err
		}
		if !ok {
			return agent_resp.TraceScoreResponse{}, agent_domain.ErrNotFound
		}
	}
	now := time.Now().UTC()
	saved, err := s.repository.AgentTrace.UpsertScore(ctx, repository.AgentTraceScore{
		ID:        idgen.Next(),
		SessionID: run.SessionID,
		RunID:     run.ID,
		SpanID:    input.SpanID,
		Name:      input.Name,
		Value:     input.Value,
		Comment:   strings.TrimSpace(input.Comment),
		Source:    agent_domain.TraceScoreSourceUser,
		CreatedAt: now,
		UpdatedAt: now,
	})
	return toTraceScoreResponse(saved), err
}

// DeleteTraceScore 删除一条评分。
func (s *Service) DeleteTraceScore(ctx context.Context, id int64) error {
	return s.repository.AgentTrace.DeleteScore(ctx, id)
}

// ListTraceSessions 按最近执行倒序分页列出会话级汇总。
func (s *Service) ListTraceSessions(ctx context.Context, query string, limit, offset int) (agent_resp.TraceSessionListResponse, error) {
	rows, total, err := s.repository.AgentTrace.ListSessions(ctx, query, limit, offset)
	if err != nil {
		return agent_resp.TraceSessionListResponse{}, err
	}
	items := make([]agent_resp.TraceSessionSummaryResponse, len(rows))
	for i, row := range rows {
		items[i] = agent_resp.TraceSessionSummaryResponse{
			SessionID:        row.SessionID,
			Title:            row.Title,
			RunCount:         row.RunCount,
			FailedRuns:       row.FailedRuns,
			FirstRunAt:       row.FirstRunAt,
			LastRunAt:        row.LastRunAt,
			InputTokens:      row.InputTokens,
			OutputTokens:     row.OutputTokens,
			CostTotal:        row.CostTotal,
			ErrorCount:       row.ErrorCount,
			WarningCount:     row.WarningCount,
			FeedbackPositive: row.FeedbackPositive,
			FeedbackNegative: row.FeedbackNegative,
		}
	}
	return agent_resp.TraceSessionListResponse{Items: items, Total: total}, nil
}

// traceCostAlert 计算当日（服务器本地时区）模型成本，并与每日告警阈值比较。
func traceCostAlert(ctx context.Context, repos *repository.Store) (agent_resp.TraceCostAlert, error) {
	settings, _, err := loadTraceSettings(ctx, repos)
	if err != nil {
		return agent_resp.TraceCostAlert{}, err
	}
	now := time.Now()
	year, month, day := now.Date()
	today, err := repos.AgentTrace.CostSince(ctx, time.Date(year, month, day, 0, 0, 0, 0, now.Location()))
	if err != nil {
		return agent_resp.TraceCostAlert{}, err
	}
	return agent_resp.TraceCostAlert{
		TodayCost:        today,
		DailyCostWarning: settings.DailyCostWarning,
		Exceeded:         settings.DailyCostWarning > 0 && today > settings.DailyCostWarning,
	}, nil
}

// toTraceScoreResponse 投影评分行。
func toTraceScoreResponse(score repository.AgentTraceScore) agent_resp.TraceScoreResponse {
	return agent_resp.TraceScoreResponse{
		ID:        score.ID,
		SessionID: score.SessionID,
		RunID:     score.RunID,
		SpanID:    score.SpanID,
		Name:      score.Name,
		Value:     score.Value,
		Comment:   score.Comment,
		Source:    score.Source,
		CreatedAt: score.CreatedAt,
		UpdatedAt: score.UpdatedAt,
	}
}

// toTraceScoreResponses 投影评分列表，空列表编码为 []。
func toTraceScoreResponses(scores []repository.AgentTraceScore) []agent_resp.TraceScoreResponse {
	out := make([]agent_resp.TraceScoreResponse, len(scores))
	for i, score := range scores {
		out[i] = toTraceScoreResponse(score)
	}
	return out
}
