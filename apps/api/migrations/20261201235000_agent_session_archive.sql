-- +goose Up
ALTER TABLE omw_agent_session
    ADD COLUMN archived_at timestamptz NULL;

CREATE INDEX omw_agent_session_active_updated_idx
    ON omw_agent_session (updated_at DESC, id DESC)
    WHERE archived_at IS NULL;

CREATE INDEX omw_agent_session_archived_updated_idx
    ON omw_agent_session (updated_at DESC, id DESC)
    WHERE archived_at IS NOT NULL;

COMMENT ON COLUMN omw_agent_session.archived_at IS '归档时间；为空表示活跃会话，非空表示位于归档桶中';

-- +goose Down
DROP INDEX IF EXISTS omw_agent_session_archived_updated_idx;
DROP INDEX IF EXISTS omw_agent_session_active_updated_idx;
ALTER TABLE omw_agent_session DROP COLUMN IF EXISTS archived_at;
