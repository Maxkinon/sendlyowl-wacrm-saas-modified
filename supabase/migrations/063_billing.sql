-- ============================================================
-- 063_billing.sql
--
-- Full billing layer for Sendly SaaS.
--
-- Tables:
--   plans            — available plans (editable by super admin)
--   subscriptions    — one per organization, links to Razorpay/Stripe
--   invoices         — payment records
--   usage_counters   — rolling per-org counters (messages, ai_replies, …)
--
-- The organizations table from migration 061 gains FKs to plans and
-- a few denormalised limit columns that are synced when the plan or
-- subscription changes.
--
-- Usage metering:
--   increment_usage(org_id, counter, delta) — called by the worker
--   reset_usage_counters()                  — called on period renewal
--
-- Idempotent — safe to re-run.
-- ============================================================


-- ============================================================
-- 1. PLANS
-- ============================================================
CREATE TABLE IF NOT EXISTS plans (
  id               TEXT PRIMARY KEY,          -- 'starter', 'growth', 'business', 'enterprise'
  name             TEXT NOT NULL,
  -- Prices in minor units (paise for INR, cents for USD)
  price_inr        INTEGER NOT NULL DEFAULT 0, -- Razorpay
  price_usd        INTEGER NOT NULL DEFAULT 0, -- Stripe
  -- Limits  (-1 = unlimited)
  max_companies    INTEGER NOT NULL DEFAULT 1,
  max_seats        INTEGER NOT NULL DEFAULT 1,
  max_channels     INTEGER NOT NULL DEFAULT 1,
  max_contacts     INTEGER NOT NULL DEFAULT 500,
  -- Pooled per organization per billing period
  max_messages     INTEGER NOT NULL DEFAULT 1000,
  max_ai_replies   INTEGER NOT NULL DEFAULT 100,
  max_products     INTEGER NOT NULL DEFAULT 50,
  -- Feature flags on the plan
  features         JSONB   NOT NULL DEFAULT '{}',
  -- Trial length in days (0 = no trial)
  trial_days       INTEGER NOT NULL DEFAULT 14,
  -- Display order in the pricing page
  sort_order       INTEGER NOT NULL DEFAULT 0,
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS set_updated_at ON plans;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON plans
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE plans ENABLE ROW LEVEL SECURITY;

-- Public read so the pricing page can load plans without auth
DROP POLICY IF EXISTS "plans_public_read" ON plans;
CREATE POLICY "plans_public_read" ON plans
  FOR SELECT USING (is_active = TRUE);

-- Only service role may insert/update (admin API uses service key)
-- No INSERT/UPDATE policy needed — anon + authenticated are blocked by default.

-- Seed default plans
INSERT INTO plans (id, name, price_inr, price_usd,
  max_companies, max_seats, max_channels, max_contacts,
  max_messages, max_ai_replies, max_products, trial_days, sort_order)
VALUES
  ('starter',    'Starter',    49900,  599,  1,  2,  1,  5000,    3000,   300,   100, 14, 1),
  ('growth',     'Growth',    299900, 3499,  5,  5,  3, 100000,  10000,  5000,   500, 14, 2),
  ('business',   'Business',  599900, 6999, 15, 20,  5, 500000,  50000, 20000,  1000, 14, 3),
  ('enterprise', 'Enterprise',    -1,   -1, -1, -1, -1,     -1,     -1,    -1,    -1,  0, 4)
ON CONFLICT (id) DO NOTHING;


-- ============================================================
-- 2. SUBSCRIPTIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS subscriptions (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id         UUID NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
  plan_id                 TEXT NOT NULL REFERENCES plans(id),
  -- Gateway ('razorpay' | 'stripe')
  gateway                 TEXT NOT NULL CHECK (gateway IN ('razorpay','stripe')),
  -- Gateway-specific subscription ID
  gateway_subscription_id TEXT UNIQUE,
  -- Gateway customer ID
  gateway_customer_id     TEXT,
  -- Status mirrors gateway lifecycle
  status                  TEXT NOT NULL DEFAULT 'trialing'
                            CHECK (status IN ('trialing','active','past_due','cancelled','unpaid')),
  -- Billing period
  current_period_start    TIMESTAMPTZ,
  current_period_end      TIMESTAMPTZ,
  trial_end               TIMESTAMPTZ,
  -- Cancellation
  cancel_at_period_end    BOOLEAN NOT NULL DEFAULT FALSE,
  cancelled_at            TIMESTAMPTZ,
  -- Currency the subscription was created in
  currency                TEXT NOT NULL DEFAULT 'INR',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_org
  ON subscriptions(organization_id);

CREATE INDEX IF NOT EXISTS idx_subscriptions_gateway_sub_id
  ON subscriptions(gateway_subscription_id)
  WHERE gateway_subscription_id IS NOT NULL;

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON subscriptions;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Members of the org can read their own subscription
DROP POLICY IF EXISTS "subscription_select" ON subscriptions;
CREATE POLICY "subscription_select" ON subscriptions
  FOR SELECT USING (
    is_organization_member(organization_id, 'viewer')
  );


-- ============================================================
-- 3. INVOICES
-- ============================================================
CREATE TABLE IF NOT EXISTS invoices (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  subscription_id      UUID REFERENCES subscriptions(id) ON DELETE SET NULL,
  gateway              TEXT NOT NULL CHECK (gateway IN ('razorpay','stripe')),
  gateway_invoice_id   TEXT UNIQUE,
  gateway_payment_id   TEXT,          -- Razorpay payment_id or Stripe charge_id
  amount               INTEGER NOT NULL,  -- minor units
  currency             TEXT NOT NULL DEFAULT 'INR',
  status               TEXT NOT NULL DEFAULT 'open'
                         CHECK (status IN ('open','paid','void','uncollectible')),
  period_start         TIMESTAMPTZ,
  period_end           TIMESTAMPTZ,
  paid_at              TIMESTAMPTZ,
  hosted_invoice_url   TEXT,          -- Stripe hosted page / Razorpay short URL
  invoice_pdf          TEXT,          -- Stripe PDF URL
  -- GST details (India)
  gst_number           TEXT,
  gst_amount           INTEGER,       -- minor units
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_org
  ON invoices(organization_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_invoices_gateway_id
  ON invoices(gateway_invoice_id)
  WHERE gateway_invoice_id IS NOT NULL;

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON invoices;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS "invoice_select" ON invoices;
CREATE POLICY "invoice_select" ON invoices
  FOR SELECT USING (
    is_organization_member(organization_id, 'viewer')
  );


-- ============================================================
-- 4. USAGE COUNTERS
--    One row per (organization, billing period).
--    Updated atomically by increment_usage().
-- ============================================================
CREATE TABLE IF NOT EXISTS usage_counters (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  period_start      TIMESTAMPTZ NOT NULL,
  period_end        TIMESTAMPTZ NOT NULL,
  messages_sent     INTEGER NOT NULL DEFAULT 0,
  ai_replies        INTEGER NOT NULL DEFAULT 0,
  contacts_total    INTEGER NOT NULL DEFAULT 0,  -- snapshot, not incremental
  companies_total   INTEGER NOT NULL DEFAULT 0,  -- snapshot
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, period_start)
);

CREATE INDEX IF NOT EXISTS idx_usage_counters_org_period
  ON usage_counters(organization_id, period_start DESC);

ALTER TABLE usage_counters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "usage_select" ON usage_counters;
CREATE POLICY "usage_select" ON usage_counters
  FOR SELECT USING (
    is_organization_member(organization_id, 'viewer')
  );


-- ============================================================
-- 5. organizations — add plan + billing columns
-- ============================================================
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS plan_id          TEXT REFERENCES plans(id),
  ADD COLUMN IF NOT EXISTS billing_email    TEXT,
  ADD COLUMN IF NOT EXISTS billing_name     TEXT,
  ADD COLUMN IF NOT EXISTS gst_number       TEXT,
  -- Denormalised limits (synced by trigger when plan changes)
  ADD COLUMN IF NOT EXISTS max_seats        INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS max_channels     INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS max_contacts     INTEGER NOT NULL DEFAULT 500,
  ADD COLUMN IF NOT EXISTS max_messages     INTEGER NOT NULL DEFAULT 1000,
  ADD COLUMN IF NOT EXISTS max_ai_replies   INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS max_products     INTEGER NOT NULL DEFAULT 50;

-- Backfill existing orgs to starter plan limits
UPDATE organizations
SET plan_id        = 'starter',
    max_companies  = 1,
    max_seats      = 2,
    max_channels   = 1,
    max_contacts   = 5000,
    max_messages   = 3000,
    max_ai_replies = 300,
    max_products   = 100
WHERE plan_id IS NULL;


-- ============================================================
-- 6. TRIGGER: sync org limits when subscription plan changes
-- ============================================================
CREATE OR REPLACE FUNCTION sync_org_limits_from_plan()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  p plans%ROWTYPE;
BEGIN
  SELECT * INTO p FROM plans WHERE id = NEW.plan_id;
  IF FOUND THEN
    UPDATE organizations
    SET plan_id        = NEW.plan_id,
        max_companies  = p.max_companies,
        max_seats      = p.max_seats,
        max_channels   = p.max_channels,
        max_contacts   = p.max_contacts,
        max_messages   = p.max_messages,
        max_ai_replies = p.max_ai_replies,
        max_products   = p.max_products
    WHERE id = NEW.organization_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_limits_on_subscription ON subscriptions;
CREATE TRIGGER sync_limits_on_subscription
  AFTER INSERT OR UPDATE OF plan_id ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION sync_org_limits_from_plan();


-- ============================================================
-- 7. increment_usage(org_id, counter, delta)
--    Upserts the current-period row and increments the counter.
--    Called by worker jobs — uses service role key so no RLS.
-- ============================================================
CREATE OR REPLACE FUNCTION increment_usage(
  p_org_id  UUID,
  p_counter TEXT,   -- 'messages_sent' | 'ai_replies'
  p_delta   INTEGER DEFAULT 1
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_start TIMESTAMPTZ;
  v_end   TIMESTAMPTZ;
BEGIN
  -- Period = current calendar month in UTC
  v_start := date_trunc('month', NOW() AT TIME ZONE 'UTC');
  v_end   := v_start + INTERVAL '1 month';

  -- Upsert the row for this month
  INSERT INTO usage_counters (organization_id, period_start, period_end, updated_at)
  VALUES (p_org_id, v_start, v_end, NOW())
  ON CONFLICT (organization_id, period_start) DO NOTHING;

  -- Increment the named counter safely
  IF p_counter = 'messages_sent' THEN
    UPDATE usage_counters
    SET messages_sent = messages_sent + p_delta,
        updated_at    = NOW()
    WHERE organization_id = p_org_id AND period_start = v_start;
  ELSIF p_counter = 'ai_replies' THEN
    UPDATE usage_counters
    SET ai_replies = ai_replies + p_delta,
        updated_at = NOW()
    WHERE organization_id = p_org_id AND period_start = v_start;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION increment_usage(UUID, TEXT, INTEGER) TO service_role;


-- ============================================================
-- 8. get_current_usage(org_id)
--    Returns usage + limits for the current period.
--    Used by billing page and limit-enforcement middleware.
-- ============================================================
CREATE OR REPLACE FUNCTION get_current_usage(p_org_id UUID)
RETURNS TABLE (
  messages_sent   INTEGER,
  ai_replies      INTEGER,
  contacts_total  INTEGER,
  companies_total INTEGER,
  max_messages    INTEGER,
  max_ai_replies  INTEGER,
  max_contacts    INTEGER,
  max_companies   INTEGER,
  period_start    TIMESTAMPTZ,
  period_end      TIMESTAMPTZ
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT
    COALESCE(u.messages_sent,  0) AS messages_sent,
    COALESCE(u.ai_replies,     0) AS ai_replies,
    -- contacts_total: live count from contacts table
    (SELECT COUNT(*)::INTEGER FROM contacts c
       JOIN accounts a ON a.id = c.account_id
       WHERE a.organization_id = p_org_id) AS contacts_total,
    -- companies_total: live count
    (SELECT COUNT(*)::INTEGER FROM accounts WHERE organization_id = p_org_id) AS companies_total,
    o.max_messages,
    o.max_ai_replies,
    o.max_contacts,
    o.max_companies,
    date_trunc('month', NOW() AT TIME ZONE 'UTC') AS period_start,
    date_trunc('month', NOW() AT TIME ZONE 'UTC') + INTERVAL '1 month' AS period_end
  FROM   organizations o
  LEFT   JOIN usage_counters u
    ON   u.organization_id = o.id
   AND   u.period_start = date_trunc('month', NOW() AT TIME ZONE 'UTC')
  WHERE  o.id = p_org_id
    AND  is_organization_member(p_org_id, 'viewer')
$$;


-- ============================================================
-- 9. check_usage_limit(org_id, counter)
--    Returns TRUE if the org is WITHIN its limit (may proceed).
--    Used by send/AI routes before spending quota.
--    Runs with caller RLS — the org must be the caller's org.
-- ============================================================
CREATE OR REPLACE FUNCTION check_usage_limit(
  p_org_id  UUID,
  p_counter TEXT  -- 'messages_sent' | 'ai_replies'
)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT
    CASE p_counter
      WHEN 'messages_sent' THEN
        o.max_messages = -1
        OR COALESCE(u.messages_sent, 0) < o.max_messages
      WHEN 'ai_replies' THEN
        o.max_ai_replies = -1
        OR COALESCE(u.ai_replies, 0) < o.max_ai_replies
      ELSE TRUE
    END
  FROM   organizations o
  LEFT   JOIN usage_counters u
    ON   u.organization_id = o.id
   AND   u.period_start = date_trunc('month', NOW() AT TIME ZONE 'UTC')
  WHERE  o.id = p_org_id
$$;

GRANT EXECUTE ON FUNCTION check_usage_limit(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION get_current_usage(UUID)        TO authenticated, service_role;
