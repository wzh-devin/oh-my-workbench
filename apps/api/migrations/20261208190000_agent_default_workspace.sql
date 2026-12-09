-- +goose Up
ALTER TABLE omw_agent_workspace ADD COLUMN is_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX omw_agent_workspace_default_idx ON omw_agent_workspace (is_default) WHERE is_default;

-- Generated workspace IDs are Snowflake IDs. Reserve 1 for the initial workspace.
INSERT INTO omw_agent_workspace (id, name, kind, root_key, status, is_default, created_at, updated_at)
VALUES (1, '默认工作区', 'cloud', 'ws_1', 'ready', true, now(), now());

UPDATE omw_agent_session SET workspace_id = 1 WHERE workspace_id IS NULL;

-- +goose Down
UPDATE omw_agent_session SET workspace_id = NULL WHERE workspace_id = 1;
DELETE FROM omw_agent_workspace WHERE id = 1;
DROP INDEX omw_agent_workspace_default_idx;
ALTER TABLE omw_agent_workspace DROP COLUMN is_default;
