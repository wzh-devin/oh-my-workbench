package chat

import (
	"context"
	"encoding/json"

	agent_domain "github.com/devin/oh-my-workbench/api/internal/domain/agent"
	agent_dto "github.com/devin/oh-my-workbench/api/internal/domain/dto/agent"
	"github.com/devin/oh-my-workbench/api/internal/repository"
	"github.com/devin/oh-my-workbench/api/internal/shared/jsonconfig"
)

const (
	// checkpointKey 是会话配置中保存上下文压缩检查点的键。
	checkpointKey = "compaction"
	// maxSummaryBytes 限制单个会话摘要，摘要会在之后每次 Run 中原样发送给模型。
	maxSummaryBytes = 64 << 10
)

// sessionCheckpoint 读取会话的压缩检查点；从未压缩过的会话返回零值。
func sessionCheckpoint(config map[string]json.RawMessage) (agent_dto.ContextCheckpoint, error) {
	var checkpoint agent_dto.ContextCheckpoint
	raw, exists := config[checkpointKey]
	if !exists {
		return checkpoint, nil
	}
	err := json.Unmarshal(raw, &checkpoint)
	return checkpoint, err
}

// lastContextTokens 取会话上一次模型调用的真实上下文占用。不同模型的分词器不同，换了模型配置则视为未知。
func lastContextTokens(latest repository.AgentRun, modelConfigID string) (int64, error) {
	var result storedRunResult
	if err := json.Unmarshal(latest.Result, &result); err != nil {
		return 0, err
	}
	if result.Usage.ModelConfigID != modelConfigID {
		return 0, nil
	}
	return result.Usage.ContextTokens, nil
}

// saveCheckpoint 返回本次 Run 持久化检查点的回调。边界只能前移，且只能落在本次用户消息之前的历史上；
// 新摘要必须非空。会话锁保证与并发的配置写入互不覆盖。
func (s *Service) saveCheckpoint(sessionID, userMessageSeq int64) func(context.Context, agent_dto.ContextCheckpoint) error {
	return func(ctx context.Context, next agent_dto.ContextCheckpoint) error {
		return s.repository.AgentSession.Write(ctx, func(tx *repository.Store) error {
			session, err := tx.AgentSession.Lock(ctx, sessionID)
			if err != nil {
				return err
			}
			config, err := jsonconfig.Parse(session.Config)
			if err != nil {
				return err
			}
			current, err := sessionCheckpoint(config)
			if err != nil {
				return err
			}
			if next.SummarySeq < current.SummarySeq || next.MaskSeq < current.MaskSeq ||
				next.SummarySeq >= userMessageSeq || next.MaskSeq >= userMessageSeq ||
				len(next.Summary) > maxSummaryBytes ||
				(next.SummarySeq > 0 && next.Summary == "") {
				// 违反约定的检查点说明 Runtime 协议出错，与其他非法控制帧一样终止本次 Run。
				return agent_domain.ErrUnavailable
			}
			if config[checkpointKey], err = json.Marshal(next); err != nil {
				return err
			}
			raw, err := jsonconfig.Marshal(config)
			if err != nil {
				return err
			}
			return tx.AgentSession.SaveConfig(ctx, sessionID, raw)
		})
	}
}
