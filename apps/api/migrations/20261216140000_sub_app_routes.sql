-- +goose Up
-- One bounded checkpoint per private Traefik node. An interrupted attempt keeps the previous proof
-- and all hostnames that still need to be checked for withdrawal.
CREATE TABLE omw_sub_app_route (
    node text PRIMARY KEY,
    attempt text NOT NULL,
    desired jsonb NOT NULL,
    probe_scope jsonb NOT NULL,
    started_at timestamptz NOT NULL,
    verified jsonb NOT NULL DEFAULT '{}',
    route_version text,
    verified_at timestamptz,
    settled_at timestamptz,
    recovered boolean
);

-- +goose Down
DROP TABLE omw_sub_app_route;
