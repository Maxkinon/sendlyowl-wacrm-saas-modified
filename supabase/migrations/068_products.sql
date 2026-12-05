-- ============================================================
-- 068_products.sql
--
-- Products module — per-company product catalog for the CRM.
-- Mirrors the ai_knowledge_documents pattern (migration 030):
--   account_id-scoped, is_account_member() RLS.
--
-- Tables:
--   products          — the catalog (name, price, SKU, stock, image)
--   product_variants   — optional size/colour variants per product
--
-- Plan limit: max_contacts_per_company is reused for products
-- (a product row is company-scoped, like a contact row).
-- ============================================================

-- Extensions (idempotent)
CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- trigram index for name search
CREATE EXTENSION IF NOT EXISTS vector;    -- pgvector for AI product search

CREATE TABLE IF NOT EXISTS products (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  -- Catalog fields
  name          TEXT NOT NULL,
  description   TEXT,
  sku           TEXT,
  price         NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency      TEXT NOT NULL DEFAULT 'USD',
  stock         INTEGER NOT NULL DEFAULT 0,
  category      TEXT,
  image_url     TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT true,

  -- Track how often agents send this product (marketing insight)
  times_sent    INTEGER NOT NULL DEFAULT 0,

  -- Embedding for AI product search ("do you have X in stock?")
  embedding     vector(1536),

  metadata      JSONB DEFAULT '{}',

  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- One SKU per company (when SKU is set)
  UNIQUE (account_id, sku)
);

-- Search indexes — every index starts with account_id (plan section 5)
CREATE INDEX idx_products_account_active
  ON products(account_id, is_active, created_at DESC);

CREATE INDEX idx_products_account_name
  ON products(account_id, name);

CREATE INDEX idx_products_account_category
  ON products(account_id, category)
  WHERE category IS NOT NULL;

-- Trigram index for fast LIKE search on name (mirrors contacts)
CREATE INDEX idx_products_name_trigram
  ON products USING gin (name gin_trgm_ops);

-- updated_at trigger
CREATE OR REPLACE FUNCTION set_products_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_updated_at ON products;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION set_products_updated_at();

-- ============================================================
-- Product variants (size / colour with own price + stock)
-- ============================================================

CREATE TABLE IF NOT EXISTS product_variants (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,

  name        TEXT NOT NULL,           -- e.g. "Large / Red"
  sku         TEXT,
  price       NUMERIC(12,2),           -- NULL = inherit product price
  stock       INTEGER NOT NULL DEFAULT 0,

  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (product_id, name)
);

CREATE INDEX idx_product_variants_product
  ON product_variants(product_id);

-- ============================================================
-- RLS
-- ============================================================

ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_variants ENABLE ROW LEVEL SECURITY;

-- Anyone in the company can browse the catalog
DROP POLICY IF EXISTS "products_select" ON products;
CREATE POLICY "products_select" ON products
  FOR SELECT
  USING (is_account_member(account_id));

-- Agents and above can create
DROP POLICY IF EXISTS "products_insert" ON products;
CREATE POLICY "products_insert" ON products
  FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

-- Agents can update (stock changes, price tweaks)
DROP POLICY IF EXISTS "products_update" ON products;
CREATE POLICY "products_update" ON products
  FOR UPDATE
  USING (is_account_member(account_id, 'agent'));

-- Admins can delete
DROP POLICY IF EXISTS "products_delete" ON products;
CREATE POLICY "products_delete" ON products
  FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Variants: same policies
DROP POLICY IF EXISTS "variants_select" ON product_variants;
CREATE POLICY "variants_select" ON product_variants
  FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS "variants_insert" ON product_variants;
CREATE POLICY "variants_insert" ON product_variants
  FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "variants_update" ON product_variants;
CREATE POLICY "variants_update" ON product_variants
  FOR UPDATE
  USING (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "variants_delete" ON product_variants;
CREATE POLICY "variants_delete" ON product_variants
  FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ============================================================
-- AI semantic product search (mirrors match_ai_knowledge_semantic)
-- ============================================================

CREATE OR REPLACE FUNCTION match_products_semantic(
  p_account_id   UUID,
  p_query_embedding vector(1536),
  p_match_count  INTEGER DEFAULT 5
)
RETURNS TABLE (
  id            UUID,
  name          TEXT,
  description   TEXT,
  price         NUMERIC,
  currency      TEXT,
  stock         INTEGER,
  image_url     TEXT,
  similarity    FLOAT
)
LANGUAGE sql STABLE
AS $$
  SELECT
    p.id, p.name, p.description, p.price, p.currency, p.stock, p.image_url,
    1 - (p.embedding <=> p_query_embedding) AS similarity
  FROM products p
  WHERE p.account_id = p_account_id
    AND p.is_active = true
    AND p.embedding IS NOT NULL
  ORDER BY p.embedding <=> p_query_embedding
  LIMIT p_match_count;
$$;

-- Lexical fallback (name/description ILIKE + rank by stock > 0)
CREATE OR REPLACE FUNCTION search_products_lexical(
  p_account_id  UUID,
  p_query       TEXT,
  p_match_count INTEGER DEFAULT 10
)
RETURNS TABLE (
  id            UUID,
  name          TEXT,
  description   TEXT,
  price         NUMERIC,
  currency      TEXT,
  stock         INTEGER,
  image_url     TEXT
)
LANGUAGE sql STABLE
AS $$
  SELECT
    p.id, p.name, p.description, p.price, p.currency, p.stock, p.image_url
  FROM products p
  WHERE p.account_id = p_account_id
    AND p.is_active = true
    AND (
      p.name ILIKE '%' || p_query || '%'
      OR p.description ILIKE '%' || p_query || '%'
      OR p.sku ILIKE '%' || p_query || '%'
      OR p.category ILIKE '%' || p_query || '%'
    )
  ORDER BY (p.stock > 0) DESC, p.times_sent DESC, p.name ASC
  LIMIT p_match_count;
$$;
