ALTER TABLE payments ADD COLUMN return_url TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS order_notices (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL,
  key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  recipient TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TEXT NOT NULL,
  message_id TEXT,
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS order_notices_due ON order_notices (status, next_at);
CREATE INDEX IF NOT EXISTS order_notices_order ON order_notices (order_id, id);
CREATE TABLE IF NOT EXISTS notice_cursor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  event_id INTEGER NOT NULL
);
