-- +goose Up
-- 名称由数据库按规范化值保证唯一；并发写入无需加载或扫描全部服务商。
CREATE UNIQUE INDEX omw_agent_model_provider_name_key
    ON omw_agent_model_provider (lower(btrim(name)));

-- +goose Down
DROP INDEX omw_agent_model_provider_name_key;
