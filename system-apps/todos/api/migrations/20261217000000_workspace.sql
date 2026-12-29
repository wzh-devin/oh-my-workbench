-- +goose Up
CREATE TABLE todo_owner (
  singleton boolean PRIMARY KEY DEFAULT true,
  id bigint NOT NULL
);
CREATE TABLE todo_action (
  request_id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- +goose Down
DROP TABLE todo_action;
DROP TABLE todo_owner;
