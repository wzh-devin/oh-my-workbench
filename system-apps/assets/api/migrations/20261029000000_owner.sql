-- +goose Up
CREATE TABLE asset_owner (singleton boolean PRIMARY KEY DEFAULT true, id bigint NOT NULL);
CREATE TABLE asset_action (request_id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
-- +goose Down
DROP TABLE asset_action, asset_owner;
