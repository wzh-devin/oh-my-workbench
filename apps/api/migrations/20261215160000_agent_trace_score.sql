-- +goose Up
CREATE TABLE omw_agent_trace_score (
    id         bigint PRIMARY KEY,
    session_id bigint NOT NULL,
    run_id     bigint NOT NULL,
    span_id    bigint,
    name       text NOT NULL,
    value      double precision NOT NULL,
    comment    text NOT NULL DEFAULT '',
    source     text NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL
);

-- 同一目标（Run 或其中一个 Span）、同一评分名与来源只保留一条，重复提交即修改。
CREATE UNIQUE INDEX omw_agent_trace_score_target_idx
    ON omw_agent_trace_score (run_id, COALESCE(span_id, 0), name, source);

CREATE INDEX omw_agent_trace_score_session_idx
    ON omw_agent_trace_score (session_id, created_at DESC);

COMMENT ON TABLE omw_agent_trace_score IS 'Agent Trace 评分（对齐 Langfuse Scores），挂在 Run 或单个 Span 上';
COMMENT ON COLUMN omw_agent_trace_score.span_id IS '为空表示评价整次 Run';
COMMENT ON COLUMN omw_agent_trace_score.name IS '评分名由业务代码定义与校验（user_feedback/quality）';
COMMENT ON COLUMN omw_agent_trace_score.source IS '评分来源由业务代码定义与校验（user）';

-- +goose Down
DROP TABLE IF EXISTS omw_agent_trace_score;
