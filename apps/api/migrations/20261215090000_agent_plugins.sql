-- +goose Up
CREATE TABLE omw_agent_plugin_source (
    id          bigint PRIMARY KEY,
    format      text NOT NULL,
    repo        text NOT NULL,
    ref         text NOT NULL,
    commit_sha  text NOT NULL DEFAULT '',
    title       text NOT NULL,
    catalog     jsonb NOT NULL DEFAULT '[]',
    synced_at   timestamptz NULL,
    last_error  text NOT NULL DEFAULT '',
    version     integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at  timestamptz NOT NULL,
    updated_at  timestamptz NOT NULL,
    CONSTRAINT omw_agent_plugin_source_key UNIQUE (format, repo, ref)
);

CREATE TABLE omw_agent_plugin_install (
    id                bigint PRIMARY KEY,
    kind              text NOT NULL,
    source_key        text NOT NULL,
    source_id         bigint NULL REFERENCES omw_agent_plugin_source (id) ON DELETE SET NULL,
    entry_name        text NOT NULL,
    title             text NOT NULL,
    release           jsonb NOT NULL,
    previous_release  jsonb NULL,
    components        jsonb NOT NULL DEFAULT '{}',
    enabled           boolean NOT NULL DEFAULT true,
    version           integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at        timestamptz NOT NULL,
    updated_at        timestamptz NOT NULL,
    CONSTRAINT omw_agent_plugin_install_key UNIQUE (kind, source_key, entry_name)
);

CREATE TABLE omw_agent_mcp_connection (
    id           bigint PRIMARY KEY,
    install_id   bigint NOT NULL REFERENCES omw_agent_plugin_install (id) ON DELETE CASCADE,
    server_name  text NOT NULL,
    url          text NOT NULL,
    auth         text NOT NULL,
    credential   bytea NULL,
    revision     integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    tools        jsonb NOT NULL DEFAULT '[]',
    status       text NOT NULL,
    last_error   text NOT NULL DEFAULT '',
    checked_at   timestamptz NULL,
    version      integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at   timestamptz NOT NULL,
    updated_at   timestamptz NOT NULL,
    CONSTRAINT omw_agent_mcp_connection_key UNIQUE (install_id, server_name)
);

COMMENT ON TABLE omw_agent_plugin_source IS '插件市场来源；catalog 是按 commit_sha 解析出的可重建缓存';
COMMENT ON TABLE omw_agent_plugin_install IS '已安装的插件包、本地技能或手动 MCP；release.root 指向 Agent 主目录下的不可变目录';
COMMENT ON COLUMN omw_agent_plugin_install.source_key IS '来源 ID，或 upload、local、manual 等内部来源键，用于唯一性';
COMMENT ON TABLE omw_agent_mcp_connection IS 'MCP 连接；凭据经 AEAD 加密，工具授权绑定定义指纹';

-- +goose Down
DROP TABLE IF EXISTS omw_agent_mcp_connection;
DROP TABLE IF EXISTS omw_agent_plugin_install;
DROP TABLE IF EXISTS omw_agent_plugin_source;
