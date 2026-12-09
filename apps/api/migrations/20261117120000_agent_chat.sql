-- +goose Up
CREATE TABLE omw_agent_session (
    id                bigint PRIMARY KEY,
    create_request_id varchar(100) NOT NULL,
    title             varchar(80) NOT NULL DEFAULT '新任务',
    version           integer NOT NULL DEFAULT 1 CHECK (version > 0),
    last_message_seq  bigint NOT NULL DEFAULT 0 CHECK (last_message_seq >= 0),
    last_event_seq    bigint NOT NULL DEFAULT 0 CHECK (last_event_seq >= 0),
    config            jsonb NOT NULL DEFAULT '{"schemaVersion":1}',
    created_at        timestamptz NOT NULL,
    updated_at        timestamptz NOT NULL,
    CONSTRAINT omw_agent_session_create_request_key UNIQUE (create_request_id)
);

CREATE INDEX omw_agent_session_updated_idx
    ON omw_agent_session (updated_at DESC, id DESC);

CREATE TABLE omw_agent_message (
    id          bigint PRIMARY KEY,
    session_id  bigint NOT NULL,
    run_id      bigint NOT NULL,
    message_seq bigint NOT NULL CHECK (message_seq > 0),
    role        text NOT NULL,
    status      text NOT NULL,
    content     jsonb NOT NULL DEFAULT '{"schemaVersion":1,"parts":[]}',
    created_at  timestamptz NOT NULL,
    updated_at  timestamptz NOT NULL,
    CONSTRAINT omw_agent_message_session_seq_key UNIQUE (session_id, message_seq)
);

CREATE INDEX omw_agent_message_run_idx
    ON omw_agent_message (run_id, role, message_seq);

CREATE TABLE omw_agent_run (
    id                bigint PRIMARY KEY,
    session_id        bigint NOT NULL,
    input_message_id  bigint NOT NULL,
    client_request_id varchar(100) NOT NULL,
    status            text NOT NULL,
    request           jsonb NOT NULL DEFAULT '{"schemaVersion":1}',
    result            jsonb NOT NULL DEFAULT '{"schemaVersion":1,"lastRuntimeSeq":0}',
    created_at        timestamptz NOT NULL,
    updated_at        timestamptz NOT NULL,
    CONSTRAINT omw_agent_run_client_request_key UNIQUE (session_id, client_request_id)
);

CREATE INDEX omw_agent_run_status_created_idx
    ON omw_agent_run (status, created_at, id);

CREATE INDEX omw_agent_run_session_created_idx
    ON omw_agent_run (session_id, created_at DESC, id DESC);

CREATE TABLE omw_agent_run_event (
    session_id bigint NOT NULL,
    seq        bigint NOT NULL CHECK (seq > 0),
    run_id     bigint NOT NULL,
    type       text NOT NULL,
    payload    jsonb NOT NULL DEFAULT '{"schemaVersion":1}',
    created_at timestamptz NOT NULL,
    PRIMARY KEY (session_id, seq)
);

CREATE INDEX omw_agent_run_event_run_seq_idx
    ON omw_agent_run_event (run_id, seq);

COMMENT ON TABLE omw_agent_session IS '单用户工作区会话，不按账号或租户划分';
COMMENT ON COLUMN omw_agent_session.create_request_id IS '创建会话的幂等请求键';
COMMENT ON COLUMN omw_agent_session.version IS '会话元数据编辑版本，不随文本增量递增';
COMMENT ON COLUMN omw_agent_session.last_message_seq IS '会话已分配的消息顺序水位';
COMMENT ON COLUMN omw_agent_session.last_event_seq IS '会话已提交的公开事件水位';
COMMENT ON COLUMN omw_agent_session.config IS '会话配置，如当前模型配置 ID；业务结构由应用层校验';

COMMENT ON TABLE omw_agent_message IS '会话消息快照；表间关联由应用层在同一事务内维护';
COMMENT ON COLUMN omw_agent_message.run_id IS '创建该消息的执行 ID；重试通过 Run.input_message_id 复用原输入';
COMMENT ON COLUMN omw_agent_message.content IS '带版本的内容块与内部协议元数据；公开响应显式投影';
COMMENT ON COLUMN omw_agent_message.role IS '角色由业务代码定义与校验，不在数据库限定枚举';
COMMENT ON COLUMN omw_agent_message.status IS '消息状态由业务代码定义与校验，不在数据库限定枚举';

COMMENT ON TABLE omw_agent_run IS '一次聊天执行，保留九列；重试创建新记录';
COMMENT ON COLUMN omw_agent_run.input_message_id IS '用户输入消息 ID，关联完整性由应用层维护';
COMMENT ON COLUMN omw_agent_run.request IS '固定的无凭据调用输入、模型快照、上下文边界及幂等摘要';
COMMENT ON COLUMN omw_agent_run.result IS '运行检查点、时间、结束原因、用量及错误，不保存回复正文';
COMMENT ON COLUMN omw_agent_run.status IS '状态及活动执行互斥由应用层在锁定会话的事务内维护';

COMMENT ON TABLE omw_agent_run_event IS '已提交的公开事件，按会话内序号补读';
COMMENT ON COLUMN omw_agent_run_event.seq IS '会话内提交顺序，不是 Runtime 序号';
COMMENT ON COLUMN omw_agent_run_event.payload IS '事件版本、消息 ID 及公开载荷，不保存凭据或内部调用快照';

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM omw_agent_session)
       OR EXISTS (SELECT 1 FROM omw_agent_message)
       OR EXISTS (SELECT 1 FROM omw_agent_run)
       OR EXISTS (SELECT 1 FROM omw_agent_run_event) THEN
        RAISE EXCEPTION 'agent chat contains data; rollback refused';
    END IF;
END $$;
-- +goose StatementEnd

DROP TABLE omw_agent_run_event;
DROP TABLE omw_agent_run;
DROP TABLE omw_agent_message;
DROP TABLE omw_agent_session;
