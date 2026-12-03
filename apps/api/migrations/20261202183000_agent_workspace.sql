-- +goose Up
CREATE TABLE omw_agent_workspace (
    id          bigint PRIMARY KEY,
    name        varchar(80) NOT NULL,
    kind        text NOT NULL,
    root_key    varchar(120) NOT NULL,
    status      text NOT NULL,
    version     integer NOT NULL DEFAULT 1 CHECK (version > 0),
    config      jsonb NOT NULL DEFAULT '{"schemaVersion":1}',
    created_at  timestamptz NOT NULL,
    updated_at  timestamptz NOT NULL,
    CONSTRAINT omw_agent_workspace_root_key_key UNIQUE (root_key)
);

CREATE INDEX omw_agent_workspace_updated_idx
    ON omw_agent_workspace (updated_at DESC, id DESC);

ALTER TABLE omw_agent_session
    ADD COLUMN workspace_id bigint NULL;

CREATE INDEX omw_agent_session_workspace_idx
    ON omw_agent_session (workspace_id)
    WHERE workspace_id IS NOT NULL;

COMMENT ON TABLE omw_agent_workspace IS 'Agent 持久化工作空间元数据，与临时沙箱计算解耦';
COMMENT ON COLUMN omw_agent_workspace.root_key IS '工作空间目录键，由后端拼接存储根路径，不保存宿主机绝对路径';
COMMENT ON COLUMN omw_agent_session.workspace_id IS '会话绑定的工作空间 ID；为空表示历史纯文本会话';

-- +goose Down
DROP INDEX IF EXISTS omw_agent_session_workspace_idx;
ALTER TABLE omw_agent_session DROP COLUMN IF EXISTS workspace_id;
DROP INDEX IF EXISTS omw_agent_workspace_updated_idx;
DROP TABLE IF EXISTS omw_agent_workspace;
