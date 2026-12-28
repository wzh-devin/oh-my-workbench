-- +goose Up
-- A system package keeps its pin across reinstalls. Existing installations used their own ID as the pin.
ALTER TABLE omw_sub_app ADD COLUMN system_bundle_id bigint;

-- +goose Down
ALTER TABLE omw_sub_app DROP COLUMN system_bundle_id;
