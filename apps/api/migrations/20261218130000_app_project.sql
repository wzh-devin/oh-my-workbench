-- +goose Up
ALTER TABLE omw_sub_app ADD COLUMN project jsonb;

-- +goose Down
ALTER TABLE omw_sub_app DROP COLUMN project;
