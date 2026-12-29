-- +goose Up
ALTER TABLE mail_owner
    ADD COLUMN proxy_ciphertext bytea,
    ADD COLUMN proxy_version integer NOT NULL DEFAULT 1 CHECK (proxy_version > 0);

-- +goose Down
ALTER TABLE mail_owner DROP COLUMN proxy_ciphertext, DROP COLUMN proxy_version;
