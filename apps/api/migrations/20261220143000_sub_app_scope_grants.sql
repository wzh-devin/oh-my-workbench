-- +goose Up
-- An old scope could be narrowed by an action switch, audience or risk override.
-- Preserve those decisions for downgrade without widening access on first startup.
CREATE TABLE omw_sub_app_retired_grant (
    config_id bigint PRIMARY KEY REFERENCES omw_sub_app_config (id) ON DELETE CASCADE,
    scopes jsonb NOT NULL,
    actions jsonb NOT NULL
);
INSERT INTO omw_sub_app_retired_grant (config_id, scopes, actions)
SELECT id, scopes, actions FROM omw_sub_app_config
WHERE actions <> '[]' OR scopes <> '[]';
UPDATE omw_sub_app_config SET scopes = '[]' WHERE scopes <> '[]';
ALTER TABLE omw_sub_app_config DROP COLUMN actions;

-- +goose Down
ALTER TABLE omw_sub_app_config ADD COLUMN actions jsonb NOT NULL DEFAULT '[]';
UPDATE omw_sub_app_config AS c
SET scopes = g.scopes, actions = g.actions
FROM omw_sub_app_retired_grant AS g WHERE c.id = g.config_id;
DROP TABLE omw_sub_app_retired_grant;
