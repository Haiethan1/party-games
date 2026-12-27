CREATE TABLE groups (
  id TEXT PRIMARY KEY CHECK (length(btrim(id)) > 0),
  name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE members (
  id TEXT PRIMARY KEY CHECK (length(btrim(id)) > 0),
  group_id TEXT NOT NULL REFERENCES groups(id),
  display_name TEXT NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 24),
  session_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_members_group_name ON members (group_id, lower(display_name));

CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES groups(id),
  created_by TEXT REFERENCES members(id),
  expires_at TIMESTAMPTZ NOT NULL,
  max_uses INTEGER NOT NULL CHECK (max_uses > 0),
  uses INTEGER NOT NULL DEFAULT 0 CHECK (uses >= 0 AND uses <= max_uses),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
