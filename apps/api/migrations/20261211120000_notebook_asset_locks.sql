-- +goose Up
-- 锁只记录在被加锁的节点上；子笔记、子目录和文件在读取时沿父链继承，加锁/解锁不改写子树。
ALTER TABLE omw_note_notebook ADD COLUMN requires_unlock BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE omw_asset_connection ADD COLUMN locked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE omw_asset_entry ADD COLUMN locked BOOLEAN NOT NULL DEFAULT FALSE;

-- +goose Down
ALTER TABLE omw_asset_entry DROP COLUMN locked;
ALTER TABLE omw_asset_connection DROP COLUMN locked;
ALTER TABLE omw_note_notebook DROP COLUMN requires_unlock;
