CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  redirect_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL,
  refund_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (provider, session_id),
  UNIQUE (order_id, attempt)
);
CREATE INDEX IF NOT EXISTS payments_order ON payments (order_id, attempt);
CREATE TABLE IF NOT EXISTS payment_events (
  id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  type TEXT NOT NULL,
  session_id TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL,
  at TEXT NOT NULL,
  UNIQUE (provider, event_id)
);
