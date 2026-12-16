-- +goose Up
CREATE TABLE omw_sub_app (
    id                     bigint PRIMARY KEY,
    slug                   text NOT NULL,
    name                   text NOT NULL,
    summary                text NOT NULL DEFAULT '',
    runtime                text NOT NULL DEFAULT '',
    stopped                boolean NOT NULL DEFAULT false,
    current_deployment_id  bigint NULL,
    created_by             bigint NOT NULL,
    version                integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at             timestamptz NOT NULL,
    updated_at             timestamptz NOT NULL,
    CONSTRAINT omw_sub_app_slug_key UNIQUE (slug)
);

CREATE TABLE omw_sub_app_release (
    id          bigint PRIMARY KEY,
    app_id      bigint NOT NULL REFERENCES omw_sub_app (id) ON DELETE CASCADE,
    number      integer NOT NULL CHECK (number > 0),
    digest      text NOT NULL,
    size_bytes  bigint NOT NULL CHECK (size_bytes >= 0),
    file_count  integer NOT NULL CHECK (file_count >= 0),
    manifest    jsonb NOT NULL,
    source      text NOT NULL,
    created_by  bigint NOT NULL,
    created_at  timestamptz NOT NULL,
    CONSTRAINT omw_sub_app_release_number_key UNIQUE (app_id, number)
);

CREATE TABLE omw_sub_app_config (
    id          bigint PRIMARY KEY,
    app_id      bigint NOT NULL REFERENCES omw_sub_app (id) ON DELETE CASCADE,
    number      integer NOT NULL CHECK (number > 0),
    env         jsonb NOT NULL DEFAULT '[]',
    secrets     bytea NULL,
    storage     jsonb NOT NULL DEFAULT '{}',
    egress      jsonb NOT NULL DEFAULT '[]',
    resources   jsonb NOT NULL DEFAULT '{}',
    actions     jsonb NOT NULL DEFAULT '[]',
    created_by  bigint NOT NULL,
    created_at  timestamptz NOT NULL,
    CONSTRAINT omw_sub_app_config_number_key UNIQUE (app_id, number)
);

CREATE TABLE omw_sub_app_deployment (
    id           bigint PRIMARY KEY,
    app_id       bigint NOT NULL REFERENCES omw_sub_app (id) ON DELETE CASCADE,
    number       integer NOT NULL CHECK (number > 0),
    release_id   bigint NOT NULL REFERENCES omw_sub_app_release (id) ON DELETE CASCADE,
    config_id    bigint NOT NULL REFERENCES omw_sub_app_config (id) ON DELETE CASCADE,
    status       text NOT NULL,
    trigger      text NOT NULL,
    rollback_of  bigint NULL,
    steps        jsonb NOT NULL DEFAULT '[]',
    error        text NOT NULL DEFAULT '',
    deployed_by  bigint NOT NULL,
    created_at   timestamptz NOT NULL,
    finished_at  timestamptz NULL,
    CONSTRAINT omw_sub_app_deployment_number_key UNIQUE (app_id, number)
);

CREATE TABLE omw_sub_app_health_check (
    id          bigint PRIMARY KEY,
    app_id      bigint NOT NULL REFERENCES omw_sub_app (id) ON DELETE CASCADE,
    ok          boolean NOT NULL,
    latency_ms  integer NOT NULL CHECK (latency_ms >= 0),
    detail      text NOT NULL DEFAULT '',
    checked_at  timestamptz NOT NULL
);
CREATE INDEX omw_sub_app_health_check_app_idx ON omw_sub_app_health_check (app_id, checked_at DESC);

CREATE TABLE omw_sub_app_event (
    id          bigint PRIMARY KEY,
    app_id      bigint NOT NULL REFERENCES omw_sub_app (id) ON DELETE CASCADE,
    kind        text NOT NULL,
    level       text NOT NULL,
    message     text NOT NULL,
    created_at  timestamptz NOT NULL
);
CREATE INDEX omw_sub_app_event_app_idx ON omw_sub_app_event (app_id, created_at DESC);

CREATE TABLE omw_sub_app_traffic (
    app_id          bigint NOT NULL REFERENCES omw_sub_app (id) ON DELETE CASCADE,
    bucket          timestamptz NOT NULL,
    requests        bigint NOT NULL DEFAULT 0 CHECK (requests >= 0),
    client_errors   bigint NOT NULL DEFAULT 0 CHECK (client_errors >= 0),
    server_errors   bigint NOT NULL DEFAULT 0 CHECK (server_errors >= 0),
    latency_ms_sum  bigint NOT NULL DEFAULT 0 CHECK (latency_ms_sum >= 0),
    latency_ms_max  integer NOT NULL DEFAULT 0 CHECK (latency_ms_max >= 0),
    PRIMARY KEY (app_id, bucket)
);

COMMENT ON TABLE omw_sub_app IS '子应用；runtime 取自线上 release 的 manifest，stopped 为用户手动停用';
COMMENT ON TABLE omw_sub_app_release IS '不可变 release；文件位于 SUB_APP_ROOT/releases/<app_id>/<digest>';
COMMENT ON TABLE omw_sub_app_config IS '不可变配置版本；secrets 为 AEAD 加密的 JSON 对象，AAD 绑定应用与版本号';
COMMENT ON TABLE omw_sub_app_deployment IS '部署 = release + 配置版本；steps 记录各阶段结果';
COMMENT ON TABLE omw_sub_app_traffic IS '网关按小时聚合的请求计数';

-- +goose Down
DROP TABLE IF EXISTS omw_sub_app_traffic;
DROP TABLE IF EXISTS omw_sub_app_event;
DROP TABLE IF EXISTS omw_sub_app_health_check;
DROP TABLE IF EXISTS omw_sub_app_deployment;
DROP TABLE IF EXISTS omw_sub_app_config;
DROP TABLE IF EXISTS omw_sub_app_release;
DROP TABLE IF EXISTS omw_sub_app;
