-- Write-ahead log of games in progress. Step 0 is the game's setup, 1..n its accepted moves.
-- Holds seeds and seat tokens: as private as the accounts tables. Rows go when the game ends.
CREATE TABLE game_log (
  room_id TEXT NOT NULL,
  step INTEGER NOT NULL,
  entry JSONB NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (room_id, step)
);
