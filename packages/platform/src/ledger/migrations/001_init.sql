CREATE TABLE ledger_settlements (
  settlement_id TEXT PRIMARY KEY CHECK (length(btrim(settlement_id)) > 0),
  group_id TEXT NOT NULL CHECK (length(btrim(group_id)) > 0),
  game_id TEXT NOT NULL CHECK (length(btrim(game_id)) > 0),
  room_code TEXT NOT NULL CHECK (length(btrim(room_code)) > 0),
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE ledger_entries (
  id BIGSERIAL PRIMARY KEY,
  settlement_id TEXT NOT NULL REFERENCES ledger_settlements(settlement_id),
  group_id TEXT NOT NULL CHECK (length(btrim(group_id)) > 0),
  account_id TEXT NOT NULL CHECK (length(btrim(account_id)) > 0),
  delta INTEGER NOT NULL
);

CREATE INDEX idx_ledger_entries_group_account ON ledger_entries (group_id, account_id);
CREATE INDEX idx_ledger_entries_group_id_desc ON ledger_entries (group_id, id DESC);
CREATE INDEX idx_ledger_entries_settlement ON ledger_entries (settlement_id);

CREATE OR REPLACE FUNCTION ledger_reject_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ledger_settlements_append_only
BEFORE UPDATE OR DELETE ON ledger_settlements
FOR EACH ROW EXECUTE FUNCTION ledger_reject_mutation();

CREATE TRIGGER trg_ledger_entries_append_only
BEFORE UPDATE OR DELETE ON ledger_entries
FOR EACH ROW EXECUTE FUNCTION ledger_reject_mutation();

CREATE TRIGGER trg_ledger_settlements_no_truncate
BEFORE TRUNCATE ON ledger_settlements
FOR EACH STATEMENT EXECUTE FUNCTION ledger_reject_mutation();

CREATE TRIGGER trg_ledger_entries_no_truncate
BEFORE TRUNCATE ON ledger_entries
FOR EACH STATEMENT EXECUTE FUNCTION ledger_reject_mutation();
