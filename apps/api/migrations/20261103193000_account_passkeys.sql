-- +goose Up
CREATE TABLE omw_account_passkey (
    user_id BIGINT NOT NULL REFERENCES omw_user(id), rp_id TEXT NOT NULL,
    user_handle BYTEA NOT NULL, credential JSONB, version INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (user_id, rp_id)
);
-- +goose Down
DROP TABLE omw_account_passkey;
