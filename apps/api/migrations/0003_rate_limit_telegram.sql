CREATE TABLE IF NOT EXISTS rate_limit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bucket TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_bucket ON rate_limit_events(bucket, created_at);

CREATE TABLE IF NOT EXISTS telegram_pending (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  failure_id TEXT NOT NULL,
  target_name TEXT NOT NULL,
  error_message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_telegram_pending_chat ON telegram_pending(chat_id, status, created_at);
