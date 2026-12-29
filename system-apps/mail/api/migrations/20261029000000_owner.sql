-- +goose Up
CREATE TABLE mail_owner (singleton boolean PRIMARY KEY DEFAULT true, id bigint NOT NULL);
CREATE TABLE mail_action (request_id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
-- +goose Down
DROP TABLE mail_action, mail_owner;
