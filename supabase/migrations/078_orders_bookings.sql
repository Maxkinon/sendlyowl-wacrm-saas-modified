-- ============================================================
-- 078_orders_bookings.sql
--
-- Orders and Bookings modules (company-scoped, like products/tickets).
--
--   orders        — a sale to a contact, with line items and totals
--   order_items   — line items; may reference a product/variant, but
--                   keep their own name/sku/price snapshot so editing
--                   or deleting the product never rewrites history
--   order_counters— per-company running number for "#1001"-style
--                   order numbers (internal, no client access)
--   bookings      — an appointment for a contact (service, time slot,
--                   optional staff member)
--
-- Totals are kept by triggers: order_items changes recompute the
-- order subtotal; any order write recomputes
--   total = subtotal - discount + shipping + tax
--
-- `source` + `external_id` let inbound webhooks (migration 079)
-- create records idempotently: the same Shopify/WooCommerce order id
-- delivered twice maps to one row.
--
-- RLS mirrors products: viewers read, agents create/update, admins
-- delete.
-- ============================================================

-- ── Orders ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS orders (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  contact_id       UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id  UUID REFERENCES conversations(id) ON DELETE SET NULL,
  order_number     TEXT,
  status           TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded')),
  payment_status   TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'partially_paid', 'paid', 'refunded')),
  payment_method   TEXT,
  payment_link_url TEXT,
  currency         TEXT NOT NULL DEFAULT 'USD',
  subtotal         NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  shipping         NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (shipping >= 0),
  tax              NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (tax >= 0),
  total            NUMERIC(12,2) NOT NULL DEFAULT 0,
  shipping_address JSONB,
  notes            TEXT,
  source           TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'inbox', 'api', 'webhook')),
  external_id      TEXT,
  metadata         JSONB NOT NULL DEFAULT '{}',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, order_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS orders_account_external_idx
  ON orders (account_id, source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_account_created_idx
  ON orders (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_account_status_idx
  ON orders (account_id, status);
CREATE INDEX IF NOT EXISTS orders_contact_idx
  ON orders (contact_id, created_at DESC) WHERE contact_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS order_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  product_id  UUID REFERENCES products(id) ON DELETE SET NULL,
  variant_id  UUID REFERENCES product_variants(id) ON DELETE SET NULL,
  name        TEXT NOT NULL,
  sku         TEXT,
  quantity    INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  line_total  NUMERIC(12,2) GENERATED ALWAYS AS (quantity * unit_price) STORED,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);

-- Per-company order number counter. No policies: only the
-- SECURITY DEFINER trigger below touches it.
CREATE TABLE IF NOT EXISTS order_counters (
  account_id  UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  last_value  INTEGER NOT NULL DEFAULT 1000
);
ALTER TABLE order_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON order_counters FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.orders_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next INTEGER;
BEGIN
  IF TG_OP = 'INSERT' AND (NEW.order_number IS NULL OR btrim(NEW.order_number) = '') THEN
    INSERT INTO order_counters AS oc (account_id, last_value)
    VALUES (NEW.account_id, 1001)
    ON CONFLICT (account_id) DO UPDATE SET last_value = oc.last_value + 1
    RETURNING last_value INTO v_next;
    NEW.order_number := '#' || v_next;
  END IF;
  NEW.total := GREATEST(0, NEW.subtotal - NEW.discount + NEW.shipping + NEW.tax);
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS orders_before_write ON orders;
CREATE TRIGGER orders_before_write BEFORE INSERT OR UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION public.orders_before_write();

CREATE OR REPLACE FUNCTION public.order_items_recompute()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order UUID := COALESCE(NEW.order_id, OLD.order_id);
BEGIN
  UPDATE orders o
  SET subtotal = COALESCE((SELECT SUM(i.line_total) FROM order_items i WHERE i.order_id = v_order), 0)
  WHERE o.id = v_order;
  IF TG_OP = 'UPDATE' AND OLD.order_id IS DISTINCT FROM NEW.order_id THEN
    UPDATE orders o
    SET subtotal = COALESCE((SELECT SUM(i.line_total) FROM order_items i WHERE i.order_id = OLD.order_id), 0)
    WHERE o.id = OLD.order_id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS order_items_recompute ON order_items;
CREATE TRIGGER order_items_recompute AFTER INSERT OR UPDATE OR DELETE ON order_items
  FOR EACH ROW EXECUTE FUNCTION public.order_items_recompute();

-- A line item must belong to the same company as its order. RLS only
-- checks the item's own account_id, so without this an agent could
-- attach an item to another company's order id and move its totals.
CREATE OR REPLACE FUNCTION public.order_items_check_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM orders o WHERE o.id = NEW.order_id AND o.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'order item account does not match its order' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS order_items_check_account ON order_items;
CREATE TRIGGER order_items_check_account BEFORE INSERT OR UPDATE ON order_items
  FOR EACH ROW EXECUTE FUNCTION public.order_items_check_account();

REVOKE ALL ON FUNCTION public.order_items_check_account() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.orders_before_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.order_items_recompute() FROM PUBLIC, anon, authenticated;

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS orders_select ON orders;
CREATE POLICY orders_select ON orders FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS orders_insert ON orders;
CREATE POLICY orders_insert ON orders FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS orders_update ON orders;
CREATE POLICY orders_update ON orders FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS orders_delete ON orders;
CREATE POLICY orders_delete ON orders FOR DELETE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS order_items_select ON order_items;
CREATE POLICY order_items_select ON order_items FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS order_items_insert ON order_items;
CREATE POLICY order_items_insert ON order_items FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS order_items_update ON order_items;
CREATE POLICY order_items_update ON order_items FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS order_items_delete ON order_items;
CREATE POLICY order_items_delete ON order_items FOR DELETE
  USING (is_account_member(account_id, 'agent'));

GRANT SELECT, INSERT, UPDATE, DELETE ON orders, order_items TO authenticated;
GRANT ALL ON orders, order_items, order_counters TO service_role;

-- ── Bookings ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS bookings (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  contact_id       UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id  UUID REFERENCES conversations(id) ON DELETE SET NULL,
  product_id       UUID REFERENCES products(id) ON DELETE SET NULL,
  service_name     TEXT NOT NULL,
  staff_id         UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  starts_at        TIMESTAMPTZ NOT NULL,
  ends_at          TIMESTAMPTZ NOT NULL,
  status           TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('pending', 'confirmed', 'completed', 'cancelled', 'no_show')),
  location         TEXT,
  notes            TEXT,
  price            NUMERIC(12,2) CHECK (price IS NULL OR price >= 0),
  currency         TEXT NOT NULL DEFAULT 'USD',
  source           TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'inbox', 'api', 'webhook')),
  external_id      TEXT,
  metadata         JSONB NOT NULL DEFAULT '{}',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS bookings_account_external_idx
  ON bookings (account_id, source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS bookings_account_starts_idx
  ON bookings (account_id, starts_at);
CREATE INDEX IF NOT EXISTS bookings_contact_idx
  ON bookings (contact_id, starts_at DESC) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS bookings_staff_idx
  ON bookings (staff_id, starts_at) WHERE staff_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.bookings_touch()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS bookings_touch ON bookings;
CREATE TRIGGER bookings_touch BEFORE UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION public.bookings_touch();

ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bookings_select ON bookings;
CREATE POLICY bookings_select ON bookings FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS bookings_insert ON bookings;
CREATE POLICY bookings_insert ON bookings FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS bookings_update ON bookings;
CREATE POLICY bookings_update ON bookings FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS bookings_delete ON bookings;
CREATE POLICY bookings_delete ON bookings FOR DELETE
  USING (is_account_member(account_id, 'admin'));

GRANT SELECT, INSERT, UPDATE, DELETE ON bookings TO authenticated;
GRANT ALL ON bookings TO service_role;
