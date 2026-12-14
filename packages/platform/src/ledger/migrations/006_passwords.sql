-- Accounts with a password log in by name, so those names are unique (ignoring case) across groups.
ALTER TABLE members ADD COLUMN password_hash TEXT;
CREATE UNIQUE INDEX idx_members_login_name ON members (lower(display_name))
  WHERE password_hash IS NOT NULL;
