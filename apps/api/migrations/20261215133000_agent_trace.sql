-- +goose Up
CREATE TABLE omw_agent_trace_span (
    id             bigint PRIMARY KEY,
    session_id     bigint NOT NULL,
    run_id         bigint NOT NULL,
    parent_span_id bigint,
    seq            integer NOT NULL CHECK (seq > 0),
    turn_index     integer NOT NULL DEFAULT 0 CHECK (turn_index >= 0),
    lane           text NOT NULL,
    kind           text NOT NULL,
    name           varchar(160) NOT NULL,
    status         text NOT NULL,
    started_at     timestamptz NOT NULL,
    ended_at       timestamptz,
    duration_ms    bigint NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
    ttft_ms        bigint CHECK (ttft_ms IS NULL OR ttft_ms >= 0),
    summary        varchar(500) NOT NULL DEFAULT '',
    has_payload    boolean NOT NULL DEFAULT false,
    attrs          jsonb NOT NULL DEFAULT '{"schemaVersion":1}',
    created_at     timestamptz NOT NULL,
    CONSTRAINT omw_agent_trace_span_run_seq_key UNIQUE (run_id, seq)
);

CREATE INDEX omw_agent_trace_span_session_idx
    ON omw_agent_trace_span (session_id, started_at, id);

CREATE INDEX omw_agent_trace_span_run_idx
    ON omw_agent_trace_span (run_id, seq);

CREATE INDEX omw_agent_trace_span_kind_status_idx
    ON omw_agent_trace_span (kind, status, started_at DESC);

CREATE TABLE omw_agent_trace_blob (
    sha256     char(64) PRIMARY KEY,
    kind       text NOT NULL,
    byte_size  integer NOT NULL CHECK (byte_size >= 0),
    content    jsonb NOT NULL,
    created_at timestamptz NOT NULL
);

CREATE TABLE omw_agent_trace_payload (
    span_id           bigint PRIMARY KEY,
    run_id            bigint NOT NULL,
    session_id        bigint NOT NULL,
    system_blob_hash  char(64),
    tools_blob_hash   char(64),
    payload           jsonb NOT NULL DEFAULT '{"schemaVersion":1}',
    byte_size         integer NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
    truncated         boolean NOT NULL DEFAULT false,
    created_at        timestamptz NOT NULL
);

CREATE INDEX omw_agent_trace_payload_run_idx
    ON omw_agent_trace_payload (run_id);

CREATE INDEX omw_agent_trace_payload_session_idx
    ON omw_agent_trace_payload (session_id);

COMMENT ON TABLE omw_agent_trace_span IS 'Agent 执行追踪节点，按泳道与父子关系记录单次 Run 内完整链路';
COMMENT ON COLUMN omw_agent_trace_span.lane IS '泳道分类由业务代码定义与校验（input/model/tool/control）';
COMMENT ON COLUMN omw_agent_trace_span.kind IS '节点类型由业务代码定义与校验（context.assemble/compaction/llm.call/tool.call/tool.approval/plan.step/run.lifecycle）';
COMMENT ON COLUMN omw_agent_trace_span.status IS '节点状态由业务代码定义与校验（running/ok/error/cancelled）';
COMMENT ON COLUMN omw_agent_trace_span.attrs IS '轻量结构化指标与扩展属性，不含凭据与大体积正文';

COMMENT ON TABLE omw_agent_trace_blob IS '按 SHA-256 内容寻址去重的追踪大对象（systemPrompt、toolSchemas 等）';
COMMENT ON TABLE omw_agent_trace_payload IS '单个追踪节点的完整按需载荷，与索引表分离以保障时间线查询性能';

-- +goose Down
DROP TABLE IF EXISTS omw_agent_trace_payload;
DROP TABLE IF EXISTS omw_agent_trace_blob;
DROP TABLE IF EXISTS omw_agent_trace_span;
