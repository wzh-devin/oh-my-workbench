-- +goose Up
ALTER TABLE omw_user ALTER COLUMN display_name TYPE varchar(100);

-- Keep image bytes out of the user lookup performed for every authenticated request.
CREATE TABLE omw_user_profile (
    user_id bigint PRIMARY KEY REFERENCES omw_user(id) ON DELETE CASCADE,
    avatar bytea
);

CREATE TABLE omw_user_identity (
    user_id bigint NOT NULL REFERENCES omw_user(id) ON DELETE CASCADE,
    provider text NOT NULL,
    subject text NOT NULL,
    label text NOT NULL,
    PRIMARY KEY (user_id, provider),
    UNIQUE (provider, subject)
);

-- +goose Down
DROP TABLE omw_user_identity;
DROP TABLE omw_user_profile;
ALTER TABLE omw_user ALTER COLUMN display_name TYPE varchar(64);
