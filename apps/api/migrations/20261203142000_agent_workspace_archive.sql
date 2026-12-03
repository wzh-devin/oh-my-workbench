-- +goose Up
ALTER TABLE omw_agent_workspace
    ADD COLUMN archived_at timestamptz NULL;

CREATE INDEX omw_agent_workspace_active_updated_idx
    ON omw_agent_workspace (updated_at DESC, id DESC)
    WHERE archived_at IS NULL;

CREATE INDEX omw_agent_workspace_archived_updated_idx
    ON omw_agent_workspace (updated_at DESC, id DESC)
    WHERE archived_at IS NOT NULL;

COMMENT ON COLUMN omw_agent_workspace.archived_at IS '归档时间；为空表示活跃工作区，非空表示位于归档桶中，仅在归档桶永久删除时才清理工作区文件';

-- +goose Down
DROP INDEX IF EXISTS omw_agent_workspace_archived_updated_idx;
DROP INDEX IF EXISTS omw_agent_workspace_active_updated_idx;
ALTER TABLE omw_agent_workspace DROP COLUMN IF EXISTS archived_at;
