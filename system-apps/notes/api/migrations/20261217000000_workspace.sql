-- +goose Up
CREATE TABLE note_owner (
  singleton boolean PRIMARY KEY DEFAULT true,
  id bigint NOT NULL
);
CREATE TABLE note_action (
  request_id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE omw_note_notebook ADD COLUMN requires_unlock BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE note_key (id TEXT PRIMARY KEY, fingerprint BYTEA NOT NULL);
CREATE TABLE note_attachment (
 id BIGINT PRIMARY KEY, note_id BIGINT NOT NULL REFERENCES omw_note(id) ON DELETE CASCADE,
 name TEXT NOT NULL, key_id TEXT NOT NULL, ciphertext BYTEA NOT NULL
);
CREATE INDEX note_attachment_parent ON note_attachment(note_id);
-- +goose Down
DROP TABLE note_attachment;
DROP TABLE note_key;
ALTER TABLE omw_note_notebook DROP COLUMN requires_unlock;
DROP TABLE note_action;
DROP TABLE note_owner;
