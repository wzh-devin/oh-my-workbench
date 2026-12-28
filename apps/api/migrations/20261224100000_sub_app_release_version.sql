-- +goose Up
ALTER TABLE omw_sub_app_release ADD COLUMN version text;
-- Keep historical ordering without changing release IDs, numbers or deployment bindings.
UPDATE omw_sub_app_release SET version = 'v1.0.' || (number - 1);
ALTER TABLE omw_sub_app_release
    ALTER COLUMN version SET NOT NULL,
    ADD CONSTRAINT omw_sub_app_release_version_key UNIQUE (app_id, version);

-- +goose Down
ALTER TABLE omw_sub_app_release DROP COLUMN version;
