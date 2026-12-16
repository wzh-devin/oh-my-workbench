-- +goose Up
ALTER TABLE omw_sub_app_deployment
    ADD COLUMN credential_generation bigint NOT NULL DEFAULT 1 CHECK (credential_generation > 0);

-- +goose Down
ALTER TABLE omw_sub_app_deployment DROP COLUMN credential_generation;
