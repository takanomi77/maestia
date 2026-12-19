-- MAESTIA Smart Memory cloud sync: additive tables only.
-- Apply before deploying the Worker/client that uses /api/memory/sync.
-- Safe to run more than once.

CREATE TABLE IF NOT EXISTS memory_events (
  user_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  card_key TEXT NOT NULL,
  card_id TEXT NOT NULL DEFAULT '',
  deck_id TEXT NOT NULL DEFAULT '',
  deck_title TEXT NOT NULL DEFAULT '',
  preview TEXT NOT NULL DEFAULT '',
  t INTEGER NOT NULL,
  rating TEXT NOT NULL,
  r INTEGER NOT NULL,
  mode TEXT NOT NULL DEFAULT 'review',
  prev_interval REAL NOT NULL DEFAULT 0,
  interval REAL NOT NULL DEFAULT 0,
  ease REAL NOT NULL DEFAULT 2.5,
  due INTEGER NOT NULL,
  state_json TEXT,
  history_only INTEGER NOT NULL DEFAULT 0,
  received_at INTEGER NOT NULL,
  change_seq INTEGER NOT NULL,
  PRIMARY KEY (user_id, event_id)
);

CREATE TABLE IF NOT EXISTS memory_states (
  user_id TEXT NOT NULL,
  card_key TEXT NOT NULL,
  card_id TEXT NOT NULL DEFAULT '',
  deck_id TEXT NOT NULL DEFAULT '',
  deck_title TEXT NOT NULL DEFAULT '',
  preview TEXT NOT NULL DEFAULT '',
  state_json TEXT NOT NULL,
  winner_seq INTEGER NOT NULL DEFAULT 0,
  last_reviewed_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  change_seq INTEGER NOT NULL,
  PRIMARY KEY (user_id, card_key)
);

CREATE TABLE IF NOT EXISTS memory_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, kind, ref)
);

CREATE INDEX IF NOT EXISTS memory_events_user_change ON memory_events (user_id, change_seq);
CREATE INDEX IF NOT EXISTS memory_events_user_card ON memory_events (user_id, card_key, t);
CREATE INDEX IF NOT EXISTS memory_states_user_change ON memory_states (user_id, change_seq);
CREATE INDEX IF NOT EXISTS memory_changes_user_seq ON memory_changes (user_id, seq);
