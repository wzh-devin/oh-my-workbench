-- +goose Up
CREATE TABLE omw_agent_model_provider (
    id                    bigint PRIMARY KEY,
    preset_id             varchar(64) NOT NULL DEFAULT 'custom',
    name                  varchar(100) NOT NULL,
    enabled               boolean NOT NULL DEFAULT true,
    config                jsonb NOT NULL DEFAULT '{}',
    credential_ciphertext bytea,
    validation            jsonb NOT NULL DEFAULT '{}',
    version               integer NOT NULL DEFAULT 1,
    config_revision       integer NOT NULL DEFAULT 1,
    created_at            timestamptz NOT NULL,
    updated_at            timestamptz NOT NULL
);

COMMENT ON TABLE omw_agent_model_provider IS '全局模型服务商连接配置';
COMMENT ON COLUMN omw_agent_model_provider.config IS '连接配置值：地址、默认协议、认证方式、非敏感请求头及超时';
COMMENT ON COLUMN omw_agent_model_provider.credential_ciphertext IS '加密后的服务商凭据，不向客户端返回';
COMMENT ON COLUMN omw_agent_model_provider.validation IS '后端维护的连接测试结果';
COMMENT ON COLUMN omw_agent_model_provider.version IS '并发编辑版本';
COMMENT ON COLUMN omw_agent_model_provider.config_revision IS '有效调用配置版本';

CREATE TABLE omw_agent_model (
    id              bigint PRIMARY KEY,
    provider_id     bigint NOT NULL,
    model_id        varchar(255) NOT NULL,
    name            varchar(100) NOT NULL,
    enabled         boolean NOT NULL DEFAULT true,
    config          jsonb NOT NULL DEFAULT '{}',
    validation      jsonb NOT NULL DEFAULT '{}',
    version         integer NOT NULL DEFAULT 1,
    config_revision integer NOT NULL DEFAULT 1,
    created_at      timestamptz NOT NULL,
    updated_at      timestamptz NOT NULL
);

CREATE UNIQUE INDEX omw_agent_model_provider_model
    ON omw_agent_model(provider_id, model_id);

COMMENT ON TABLE omw_agent_model IS '全局模型配置';
COMMENT ON COLUMN omw_agent_model.provider_id IS '所属模型服务商配置 ID，关联完整性由应用层维护';
COMMENT ON COLUMN omw_agent_model.model_id IS '供应商实际接受的模型标识，保留大小写';
COMMENT ON COLUMN omw_agent_model.config IS '模型限制、能力、模态、默认参数、协议选项及价格等配置实例数据';
COMMENT ON COLUMN omw_agent_model.validation IS '后端维护的指定模型实际调用验证结果';
COMMENT ON COLUMN omw_agent_model.version IS '并发编辑版本';
COMMENT ON COLUMN omw_agent_model.config_revision IS '有效调用配置版本';

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM omw_agent_model)
       OR EXISTS (SELECT 1 FROM omw_agent_model_provider) THEN
        RAISE EXCEPTION 'agent model configuration contains data; rollback refused';
    END IF;
END $$;
-- +goose StatementEnd

DROP TABLE omw_agent_model;
DROP TABLE omw_agent_model_provider;
