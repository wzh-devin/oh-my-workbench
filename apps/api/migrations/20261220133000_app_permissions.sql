-- +goose Up
ALTER TABLE omw_sub_app_config ADD COLUMN scopes jsonb NOT NULL DEFAULT '[]';
-- A permission-only revision preserves the launch ID and the deployer's immutable binding.
ALTER TABLE omw_sub_app_deployment ADD COLUMN permission_config_id bigint,
    ADD FOREIGN KEY (app_id, release_id, permission_config_id)
        REFERENCES omw_sub_app_config (app_id, release_id, id) ON DELETE CASCADE;

-- +goose Down
ALTER TABLE omw_sub_app_deployment DROP COLUMN permission_config_id;
ALTER TABLE omw_sub_app_config DROP COLUMN scopes;
