-- +goose Up
ALTER TABLE omw_sub_app ADD COLUMN build_source jsonb;
ALTER TABLE omw_sub_app_release ADD COLUMN provenance jsonb;
CREATE TABLE omw_sub_app_build (
 id bigint PRIMARY KEY,
 app_id bigint NOT NULL REFERENCES omw_sub_app(id) ON DELETE CASCADE,
 source jsonb NOT NULL,
 revision text NOT NULL DEFAULT '',
 publish boolean NOT NULL,
 phase text NOT NULL,
 steps jsonb NOT NULL,
 message text NOT NULL DEFAULT '',
 release_id bigint,
 created_at timestamptz NOT NULL,
 finished_at timestamptz,
 FOREIGN KEY (app_id, release_id) REFERENCES omw_sub_app_release(app_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX omw_sub_app_one_build ON omw_sub_app_build(app_id) WHERE finished_at IS NULL;
CREATE INDEX omw_sub_app_build_recent ON omw_sub_app_build(app_id, id DESC);
-- +goose Down
DROP TABLE omw_sub_app_build;
ALTER TABLE omw_sub_app_release DROP COLUMN provenance;
ALTER TABLE omw_sub_app DROP COLUMN build_source;
