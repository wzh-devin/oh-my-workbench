-- +goose Up
-- NULL means no managed store yet. Zero denotes the original data/<app> mount.
ALTER TABLE omw_sub_app ADD COLUMN data_deployment_id bigint;
UPDATE omw_sub_app a SET data_deployment_id = 0
WHERE EXISTS (
    SELECT 1 FROM omw_sub_app_deployment d
    JOIN omw_sub_app_config c ON c.id = d.config_id
    WHERE d.app_id = a.id AND d.status IN ('live', 'superseded')
      AND c.storage->>'kind' = 'managed_sqlite'
);

-- +goose Down
-- An older API only knows data/<app>. Refuse a downgrade that would silently serve stale data.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM omw_sub_app WHERE data_deployment_id > 0) THEN
        RAISE EXCEPTION 'Restore the active managed data directories before downgrading';
    END IF;
END $$;
-- +goose StatementEnd
ALTER TABLE omw_sub_app DROP COLUMN data_deployment_id;
