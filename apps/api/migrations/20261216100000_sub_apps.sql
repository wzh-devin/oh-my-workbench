-- +goose Up
CREATE TABLE omw_sub_app (
    id                     bigint PRIMARY KEY,
    slug                   text NOT NULL,
    name                   text NOT NULL,
    summary                text NOT NULL DEFAULT '',
    catalog_version        text NOT NULL DEFAULT '',
    catalog_digest         text NOT NULL DEFAULT '',
    catalog_release_id     bigint,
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
    digest       text NOT NULL,
    web_digest   text NOT NULL DEFAULT '',
    image_digest text NOT NULL DEFAULT '',
    index_digest text NOT NULL DEFAULT '',
    platform     text NOT NULL DEFAULT '',
    UNIQUE (app_id, id),
    UNIQUE (app_id, digest),
    size_bytes  bigint NOT NULL CHECK (size_bytes >= 0),
    file_count  integer NOT NULL CHECK (file_count >= 0),
    manifest    jsonb NOT NULL,
    source      text NOT NULL,
    created_by  bigint NOT NULL,
    created_at  timestamptz NOT NULL,
    CONSTRAINT omw_sub_app_release_number_key UNIQUE (app_id, number)
);

ALTER TABLE omw_sub_app ADD CONSTRAINT omw_sub_app_catalog_release_fk
    FOREIGN KEY (id, catalog_release_id) REFERENCES omw_sub_app_release (app_id, id);

CREATE TABLE omw_sub_app_config (
    id          bigint PRIMARY KEY,
    app_id      bigint NOT NULL REFERENCES omw_sub_app (id) ON DELETE CASCADE,
    number      integer NOT NULL CHECK (number > 0),
    release_id  bigint NOT NULL,
    FOREIGN KEY (app_id, release_id) REFERENCES omw_sub_app_release (app_id, id) ON DELETE CASCADE,
    UNIQUE (app_id, release_id, id),
    env         jsonb NOT NULL DEFAULT '[]',
    secrets     bytea NULL,
    egress      jsonb NOT NULL DEFAULT '[]',
    resources   jsonb NOT NULL DEFAULT '{}',
    uses        jsonb NOT NULL DEFAULT '[]',
    actions     jsonb NOT NULL DEFAULT '[]',
    created_by  bigint NOT NULL,
    created_at  timestamptz NOT NULL,
    CONSTRAINT omw_sub_app_config_number_key UNIQUE (app_id, number)
);

CREATE TABLE omw_sub_app_deployment (
    id           bigint PRIMARY KEY,
    app_id       bigint NOT NULL REFERENCES omw_sub_app (id) ON DELETE CASCADE,
    number       integer NOT NULL CHECK (number > 0),
    release_id   bigint NOT NULL,
    config_id    bigint NOT NULL,
    FOREIGN KEY (app_id, release_id, config_id) REFERENCES omw_sub_app_config (app_id, release_id, id) ON DELETE CASCADE,
    previous_deployment_id bigint,
    desired_route_version text NOT NULL DEFAULT '',
    phase        text NOT NULL DEFAULT '',
    recovery     text NOT NULL DEFAULT '',
    credential_generation bigint NOT NULL DEFAULT 1 CHECK (credential_generation > 0),
    blocks_writes boolean NOT NULL DEFAULT false,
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

CREATE UNIQUE INDEX omw_sub_app_live_idx ON omw_sub_app_deployment (app_id) WHERE status = 'live';
CREATE UNIQUE INDEX omw_sub_app_candidate_idx ON omw_sub_app_deployment (app_id) WHERE status = 'running';

CREATE TABLE omw_sub_app_instance (
    container_id text PRIMARY KEY,
    deployment_id bigint NOT NULL REFERENCES omw_sub_app_deployment (id) ON DELETE CASCADE,
    component text NOT NULL,
    release_id bigint NOT NULL,
    config_id bigint NOT NULL,
    credential_generation bigint NOT NULL CHECK (credential_generation > 0),
    started_at timestamptz NOT NULL,
    removed_at timestamptz
);
CREATE INDEX omw_sub_app_instance_deployment_idx ON omw_sub_app_instance (deployment_id);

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

COMMENT ON TABLE omw_sub_app IS '子应用；stopped 为用户手动停用';
COMMENT ON TABLE omw_sub_app_release IS '不可变 release；文件位于 SUB_APP_ROOT/releases/<app_id>/<digest>';
COMMENT ON TABLE omw_sub_app_config IS '不可变配置版本；secrets 为 AEAD 加密的 JSON 对象，AAD 绑定应用、制品与配置版本号';
COMMENT ON TABLE omw_sub_app_deployment IS '部署 = release + 配置版本；steps 记录各阶段结果';
COMMENT ON TABLE omw_sub_app_traffic IS '网关按小时聚合的请求计数';

-- +goose Down
DROP TABLE IF EXISTS omw_sub_app_traffic;
DROP TABLE IF EXISTS omw_sub_app_event;
DROP TABLE IF EXISTS omw_sub_app_health_check;
DROP TABLE IF EXISTS omw_sub_app_instance;
DROP TABLE IF EXISTS omw_sub_app_deployment;
DROP TABLE IF EXISTS omw_sub_app_config;
ALTER TABLE omw_sub_app DROP CONSTRAINT omw_sub_app_catalog_release_fk;
DROP TABLE IF EXISTS omw_sub_app_release;
DROP TABLE IF EXISTS omw_sub_app;
