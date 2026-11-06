-- +goose Up
-- 表和唯一索引已由历史迁移建立；模型能力属于密文 JSON，不重复建表或新增列。
COMMENT ON TABLE omw_system_setting IS
 '按用户和配置键保存通用设置；agent.models 保存模型服务商、模型定义和默认模型';
COMMENT ON COLUMN omw_system_setting.id IS
 '设置记录 ID，由应用 idgen 生成 BIGINT';
COMMENT ON COLUMN omw_system_setting.user_id IS
 '配置所属用户；0 表示系统级设置，agent.models 使用当前用户 ID';
COMMENT ON COLUMN omw_system_setting.key IS
 '配置键；模型配置使用 agent.models，同一用户同一配置键唯一';
COMMENT ON COLUMN omw_system_setting.value IS
 '内容编码或加密由对应模块负责；agent.models 为 AES-GCM 加密 JSON，包含连接、模型和默认选择，API Key 不返回浏览器';
COMMENT ON COLUMN omw_system_setting.version IS
 '配置并发版本；更新必须匹配当前版本，保存成功后递增';
COMMENT ON COLUMN omw_system_setting.created_at IS
 '创建时间，TIMESTAMPTZ';
COMMENT ON COLUMN omw_system_setting.updated_at IS
 '最近保存时间，TIMESTAMPTZ';
COMMENT ON INDEX omw_system_setting_user_key IS
 '保证同一用户同一配置键仅有一条记录';

-- +goose Down
-- 历史迁移未设置这些注释；回滚只撤销说明，保留表、索引和全部配置。
COMMENT ON INDEX omw_system_setting_user_key IS NULL;
COMMENT ON COLUMN omw_system_setting.updated_at IS NULL;
COMMENT ON COLUMN omw_system_setting.created_at IS NULL;
COMMENT ON COLUMN omw_system_setting.version IS NULL;
COMMENT ON COLUMN omw_system_setting.value IS NULL;
COMMENT ON COLUMN omw_system_setting.key IS NULL;
COMMENT ON COLUMN omw_system_setting.user_id IS NULL;
COMMENT ON COLUMN omw_system_setting.id IS NULL;
COMMENT ON TABLE omw_system_setting IS NULL;
