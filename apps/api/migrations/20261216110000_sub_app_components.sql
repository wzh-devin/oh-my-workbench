-- +goose Up
-- Existing directories and manifests retain their original release digests.
ALTER TABLE omw_sub_app_release
    ADD COLUMN web_digest text NOT NULL DEFAULT '',
    ADD COLUMN image_digest text NOT NULL DEFAULT '',
    ADD COLUMN index_digest text NOT NULL DEFAULT '',
    ADD COLUMN platform text NOT NULL DEFAULT '';

ALTER TABLE omw_sub_app_deployment
    ADD COLUMN previous_deployment_id bigint,
    ADD COLUMN desired_route_version text NOT NULL DEFAULT '',
    ADD COLUMN phase text NOT NULL DEFAULT '',
    ADD COLUMN recovery text NOT NULL DEFAULT '';

-- Older builds could finish writing a result after the next switch. The pointer is authoritative.
UPDATE omw_sub_app_deployment d
SET status = 'superseded'
FROM omw_sub_app a
WHERE a.id = d.app_id AND d.status = 'live' AND d.id IS DISTINCT FROM a.current_deployment_id;

UPDATE omw_sub_app_deployment d
SET previous_deployment_id = a.current_deployment_id
FROM omw_sub_app a
WHERE a.id = d.app_id AND d.status = 'running';

CREATE UNIQUE INDEX omw_sub_app_live_idx ON omw_sub_app_deployment (app_id) WHERE status = 'live';
CREATE UNIQUE INDEX omw_sub_app_candidate_idx ON omw_sub_app_deployment (app_id) WHERE status = 'running';

CREATE TABLE omw_sub_app_instance (
    container_id text PRIMARY KEY,
    deployment_id bigint NOT NULL REFERENCES omw_sub_app_deployment (id) ON DELETE CASCADE,
    component text NOT NULL,
    started_at timestamptz NOT NULL,
    removed_at timestamptz
);
CREATE INDEX omw_sub_app_instance_deployment_idx ON omw_sub_app_instance (deployment_id);

-- +goose Down
DROP TABLE omw_sub_app_instance;
DROP INDEX omw_sub_app_candidate_idx;
DROP INDEX omw_sub_app_live_idx;
ALTER TABLE omw_sub_app_deployment DROP COLUMN previous_deployment_id,
    DROP COLUMN desired_route_version, DROP COLUMN phase, DROP COLUMN recovery;
ALTER TABLE omw_sub_app_release DROP COLUMN web_digest, DROP COLUMN image_digest,
    DROP COLUMN index_digest, DROP COLUMN platform;
