-- Existing sessions get a full 90 days from the upgrade; authenticate() renews on use.
ALTER TABLE members ADD COLUMN session_expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '90 days';
