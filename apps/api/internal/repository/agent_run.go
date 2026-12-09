package repository

import (
	"context"
	"encoding/json"
	"time"

	"gorm.io/gorm"
)

// AgentRun 只保留关联、幂等、状态和时间列，调用输入与结果分别存入 JSONB。
type AgentRun struct {
	ID              int64 `gorm:"primaryKey;autoIncrement:false"`
	SessionID       int64
	InputMessageID  int64
	ClientRequestID string
	Status          string
	Request         json.RawMessage `gorm:"type:jsonb"`
	Result          json.RawMessage `gorm:"type:jsonb"`
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

func (AgentRun) TableName() string { return "omw_agent_run" }

type AgentRunRepository struct{ *Store }

func (r *AgentRunRepository) Create(ctx context.Context, record AgentRun) error {
	return agentStorageError(r.db.WithContext(ctx).Create(&record).Error)
}

func (r *AgentRunRepository) Start(ctx context.Context, id int64, now time.Time) error {
	result := r.db.WithContext(ctx).Model(&AgentRun{}).Where("id = ? AND status = ?", id, "pending").
		Updates(map[string]any{"status": "running", "updated_at": now})
	if result.Error != nil {
		return agentStorageError(result.Error)
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func (r *AgentRunRepository) Get(ctx context.Context, id int64) (AgentRun, error) {
	var record AgentRun
	err := r.db.WithContext(ctx).Where("id = ?", id).Take(&record).Error
	return record, agentStorageError(err)
}

// Latest 读取会话最后创建的 Run，用于检测尚未确认的计划。
func (r *AgentRunRepository) Latest(ctx context.Context, sessionID int64) (AgentRun, error) {
	var record AgentRun
	err := r.db.WithContext(ctx).Where("session_id = ?", sessionID).
		Order("created_at DESC, id DESC").Take(&record).Error
	return record, agentStorageError(err)
}

// ForMessages 批量读取当前消息页关联的运行元数据。
func (r *AgentRunRepository) ForMessages(ctx context.Context, sessionID int64, runIDs []int64) ([]AgentRun, error) {
	var runs []AgentRun
	err := r.db.WithContext(ctx).Select("id", "status", "request", "result").
		Where("session_id = ? AND id IN ?", sessionID, runIDs).
		Find(&runs).Error
	return runs, agentStorageError(err)
}

func (r *AgentRunRepository) ByRequest(ctx context.Context, sessionID int64, requestID string) (AgentRun, error) {
	var record AgentRun
	err := r.db.WithContext(ctx).Where("session_id = ? AND client_request_id = ?", sessionID, requestID).Take(&record).Error
	return record, agentStorageError(err)
}

func (r *AgentRunRepository) ActiveBySession(ctx context.Context, sessionID int64) (bool, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&AgentRun{}).Where("session_id = ? AND status IN ?", sessionID, []string{"pending", "running", "cancelling"}).Limit(1).Count(&count).Error
	return count > 0, agentStorageError(err)
}

func (r *AgentRunRepository) GetActiveBySession(ctx context.Context, sessionID int64) (*AgentRun, error) {
	var record AgentRun
	result := r.db.WithContext(ctx).Where("session_id = ? AND status IN ?", sessionID,
		[]string{"pending", "running", "cancelling"}).Order("created_at DESC").Limit(1).Find(&record)
	if result.Error != nil {
		return nil, agentStorageError(result.Error)
	}
	if result.RowsAffected == 0 {
		return nil, nil
	}
	return &record, nil
}

// RunUsageTotals 是会话内全部 Run 的累计用量。
type RunUsageTotals struct {
	InputTokens      int64
	OutputTokens     int64
	CacheReadTokens  int64
	CacheWriteTokens int64
	ModelCalls       int64
}

// usageTotalsSelect 是对 result.usage 各计数求和的投影；缺失字段按 0 计。
const usageTotalsSelect = "COALESCE(SUM((result->'usage'->>'inputTokens')::bigint), 0) AS input_tokens, " +
	"COALESCE(SUM((result->'usage'->>'outputTokens')::bigint), 0) AS output_tokens, " +
	"COALESCE(SUM((result->'usage'->>'cacheReadTokens')::bigint), 0) AS cache_read_tokens, " +
	"COALESCE(SUM((result->'usage'->>'cacheWriteTokens')::bigint), 0) AS cache_write_tokens, " +
	"COALESCE(SUM((result->'usage'->>'modelCalls')::bigint), 0) AS model_calls"

// UsageTotals 汇总会话全部 Run 在 result.usage 中记录的 token 消耗。
func (r *AgentRunRepository) UsageTotals(ctx context.Context, sessionID int64) (RunUsageTotals, error) {
	var totals RunUsageTotals
	err := r.db.WithContext(ctx).Model(&AgentRun{}).Where("session_id = ?", sessionID).
		Select(usageTotalsSelect).Scan(&totals).Error
	return totals, agentStorageError(err)
}

// RunModelUsage 是按执行模型分组的累计用量；模型按 Run 请求快照中的配置 ID 与 modelId 识别。
type RunModelUsage struct {
	ModelConfigID string
	ModelID       string
	RunUsageTotals
}

// UsageByModel 汇总全部会话（含已归档）的 Run 用量并按执行模型分组，只返回有 token 消耗的模型。
// 不同模型的分词器与计价不同，分组后调用方才能如实展示混用模型时的消耗构成。
func (r *AgentRunRepository) UsageByModel(ctx context.Context) ([]RunModelUsage, error) {
	var rows []RunModelUsage
	err := r.db.WithContext(ctx).Model(&AgentRun{}).
		Select("request->>'modelConfigId' AS model_config_id, request->>'modelId' AS model_id, " + usageTotalsSelect).
		Group("request->>'modelConfigId', request->>'modelId'").
		Having("COALESCE(SUM((result->'usage'->>'inputTokens')::bigint + (result->'usage'->>'outputTokens')::bigint), 0) > 0").
		Scan(&rows).Error
	return rows, agentStorageError(err)
}

// ListActive 按创建顺序读取全部未终结的 Run，用于启动时收敛上一进程的遗留执行。
func (r *AgentRunRepository) ListActive(ctx context.Context) ([]AgentRun, error) {
	var records []AgentRun
	err := r.db.WithContext(ctx).Where("status IN ?", []string{"pending", "running", "cancelling"}).
		Order("created_at, id").Find(&records).Error
	return records, agentStorageError(err)
}

func (r *AgentRunRepository) Finish(ctx context.Context, id int64, status string, result json.RawMessage, now time.Time) error {
	value := r.db.WithContext(ctx).Model(&AgentRun{}).Where("id = ? AND status IN ?", id, []string{"pending", "running", "cancelling"}).
		Updates(map[string]any{"status": status, "result": result, "updated_at": now})
	if value.Error != nil {
		return agentStorageError(value.Error)
	}
	if value.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
