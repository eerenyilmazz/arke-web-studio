CREATE TABLE IF NOT EXISTS order_documents (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  doc TEXT NOT NULL,
  title TEXT NOT NULL,
  version TEXT NOT NULL,
  html TEXT NOT NULL,
  accepted_at TEXT NOT NULL,
  UNIQUE (order_id, doc)
);
