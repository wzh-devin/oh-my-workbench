-- +goose Up
-- The request key survives removal of the installation. Never persist arguments or results.
CREATE TABLE omw_app_action_call (
    request_id text PRIMARY KEY,
    run_id text NOT NULL,
    user_id bigint NOT NULL,
    caller_id bigint NOT NULL,
    app_key text NOT NULL,
    installation_id bigint NOT NULL,
    deployment_id bigint NOT NULL,
    mode text NOT NULL,
    effect text NOT NULL,
    contract text NOT NULL,
    outcome text NOT NULL,
    started_at timestamptz NOT NULL,
    finished_at timestamptz
);
CREATE INDEX omw_app_action_call_installation ON omw_app_action_call (installation_id, started_at DESC);

-- +goose Down
DROP TABLE omw_app_action_call;
