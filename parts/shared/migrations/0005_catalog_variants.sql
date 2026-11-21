ALTER TABLE catalog_items ADD COLUMN slug TEXT;
ALTER TABLE catalog_items ADD COLUMN stock INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS catalog_items_slug ON catalog_items (slug) WHERE slug IS NOT NULL;
CREATE TABLE IF NOT EXISTS catalog_images (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES catalog_items (id) ON DELETE CASCADE,
  image_key TEXT NOT NULL,
  alt TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS catalog_images_item ON catalog_images (item_id, position, id);
CREATE TABLE IF NOT EXISTS catalog_variants (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES catalog_items (id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '{}',
  price_minor INTEGER,
  stock INTEGER,
  sku TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS catalog_variants_item ON catalog_variants (item_id, position, id);
