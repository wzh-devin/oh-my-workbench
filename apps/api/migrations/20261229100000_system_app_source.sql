-- +goose Up
-- A trusted source installation exists before its first release and has no ZIP identity.
ALTER TABLE omw_sub_app ADD COLUMN system_source boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE omw_sub_app DROP COLUMN system_source;
