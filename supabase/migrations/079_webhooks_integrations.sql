-- ============================================================
-- 079_webhooks_integrations.sql
--
-- Makes webhooks usable from the dashboard and adds the pieces the
-- Integrations page needs.
--
--   webhook_endpoints   — + name, description (outbound, from 028)
--   webhook_deliveries  — log of every outbound delivery and every
--                         inbound request, so a tenant can see what
--                         was sent/received and resend a delivery
--   inbound_webhooks    — per-company URLs that accept JSON from any
--                         tool (Shopify, WooCommerce, forms, Zapier,
--                         Make, n8n…) and turn it into a contact,
--                         order, booking or ticket via a field mapping
--   account_integrations— per-company third-party credentials
--                         (Razorpay first); secrets AES-256-GCM
--                         encrypted by the app, never readable by
--                         the browser
--
-- Inbound tokens: the URL is /api/hooks/in/<token>. We store a
-- SHA-256 hash for lookup and an encrypted copy so admins can copy
-- the URL again later.
-- ============================================================

-- ── Outbound endpoint labels ────────────────────────────────
ALTER TABLE webhook_endpoints ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE webhook_endpoints ADD COLUMN IF NOT EXISTS description TEXT;

-- ── Inbound webhooks ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS inbound_webhooks (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  name             TEXT NOT NULL,
  action           TEXT NOT NULL
    CHECK (action IN ('contact.upsert', 'order.create', 'booking.create', 'ticket.create')),
  mapping          JSONB NOT NULL DEFAULT '{}',
  token_hash       TEXT NOT NULL UNIQUE,
  token_encrypted  TEXT NOT NULL,
  token_prefix     TEXT NOT NULL,
  is_active        BOOLEAN NOT NULL DEFAULT true,
  received_count   INTEGER NOT NULL DEFAULT 0,
  failure_count    INTEGER NOT NULL DEFAULT 0,
  last_received_at TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS inbound_webhooks_account_idx ON inbound_webhooks (account_id);

ALTER TABLE inbound_webhooks ENABLE ROW LEVEL SECURITY;

-- Admin-only, like outbound endpoints' writes. Members don't need the
-- roster; the token is a credential.
DROP POLICY IF EXISTS inbound_webhooks_select ON inbound_webhooks;
CREATE POLICY inbound_webhooks_select ON inbound_webhooks FOR SELECT
  USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS inbound_webhooks_insert ON inbound_webhooks;
CREATE POLICY inbound_webhooks_insert ON inbound_webhooks FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS inbound_webhooks_update ON inbound_webhooks;
CREATE POLICY inbound_webhooks_update ON inbound_webhooks FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS inbound_webhooks_delete ON inbound_webhooks;
CREATE POLICY inbound_webhooks_delete ON inbound_webhooks FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- The browser never needs the token columns.
-- Writes go through the API with the service role.
REVOKE ALL ON inbound_webhooks FROM anon, authenticated;
GRANT SELECT (id, account_id, created_by, name, action, mapping, token_prefix, is_active,
              received_count, failure_count, last_received_at, created_at)
  ON inbound_webhooks TO authenticated;
GRANT ALL ON inbound_webhooks TO service_role;

-- ── Delivery log ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  direction     TEXT NOT NULL CHECK (direction IN ('outbound', 'inbound')),
  endpoint_id   UUID REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  inbound_id    UUID REFERENCES inbound_webhooks(id) ON DELETE CASCADE,
  event         TEXT NOT NULL,
  success       BOOLEAN NOT NULL,
  status_code   INTEGER,
  error         TEXT,
  duration_ms   INTEGER,
  request_body  JSONB,
  response_body TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS webhook_deliveries_account_idx
  ON webhook_deliveries (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS webhook_deliveries_endpoint_idx
  ON webhook_deliveries (endpoint_id, created_at DESC) WHERE endpoint_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS webhook_deliveries_inbound_idx
  ON webhook_deliveries (inbound_id, created_at DESC) WHERE inbound_id IS NOT NULL;

ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;

-- Read-only for admins; only the service role writes.
DROP POLICY IF EXISTS webhook_deliveries_select ON webhook_deliveries;
CREATE POLICY webhook_deliveries_select ON webhook_deliveries FOR SELECT
  USING (is_account_member(account_id, 'admin'));

REVOKE ALL ON webhook_deliveries FROM anon, authenticated;
GRANT SELECT ON webhook_deliveries TO authenticated;
GRANT ALL ON webhook_deliveries TO service_role;

-- Keep the log bounded: called by the app after writing a row.
CREATE OR REPLACE FUNCTION public.prune_webhook_deliveries(p_account UUID, p_keep_days INTEGER DEFAULT 30)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM webhook_deliveries
  WHERE account_id = p_account
    AND created_at < NOW() - make_interval(days => p_keep_days);
$$;
REVOKE ALL ON FUNCTION public.prune_webhook_deliveries(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_webhook_deliveries(UUID, INTEGER) TO service_role;

-- Atomic counters for inbound hooks (concurrent requests).
CREATE OR REPLACE FUNCTION public.record_inbound_webhook(p_id UUID, p_success BOOLEAN)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE inbound_webhooks
  SET received_count   = received_count + 1,
      failure_count    = CASE WHEN p_success THEN failure_count ELSE failure_count + 1 END,
      last_received_at = NOW()
  WHERE id = p_id;
$$;
REVOKE ALL ON FUNCTION public.record_inbound_webhook(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_inbound_webhook(UUID, BOOLEAN) TO service_role;

-- ── Third-party integrations ────────────────────────────────
CREATE TABLE IF NOT EXISTS account_integrations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider    TEXT NOT NULL CHECK (provider IN ('razorpay')),
  is_active   BOOLEAN NOT NULL DEFAULT true,
  -- Non-secret settings (e.g. Razorpay key_id, mode).
  config      JSONB NOT NULL DEFAULT '{}',
  -- Encrypted secrets (key_secret, webhook_secret) as one JSON string.
  secrets     TEXT,
  connected_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, provider)
);

ALTER TABLE account_integrations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_integrations_select ON account_integrations;
CREATE POLICY account_integrations_select ON account_integrations FOR SELECT
  USING (is_account_member(account_id, 'admin'));

-- Writes go through the API with the service role (secrets are
-- encrypted server-side), so authenticated gets read on safe columns.
REVOKE ALL ON account_integrations FROM anon, authenticated;
GRANT SELECT (id, account_id, provider, is_active, config, connected_by, created_at, updated_at)
  ON account_integrations TO authenticated;
GRANT ALL ON account_integrations TO service_role;
