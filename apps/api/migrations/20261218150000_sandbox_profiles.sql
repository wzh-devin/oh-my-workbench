-- +goose Up
CREATE TABLE omw_sandbox_profile (
    id bigint PRIMARY KEY,
    name text NOT NULL,
    version integer NOT NULL CHECK (version > 0),
    environment jsonb NOT NULL,
    enabled boolean NOT NULL,
    updated_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX omw_sandbox_profile_name ON omw_sandbox_profile (lower(name));

-- +goose Down
DROP TABLE omw_sandbox_profile;
