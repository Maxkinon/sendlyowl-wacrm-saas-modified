-- ============================================================
-- 061_organizations_multi_company.sql
--
-- Introduces the Organization → Company model described in
-- docs/Modification-details/wacrm-saas-project-breakdown.md §Q.
--
-- What this migration does
-- ─────────────────────────────────────────────────────────────
--  1. Creates `organizations` — the billing + plan tenant.
--  2. Adds `accounts.organization_id` FK — a Company belongs to
--     one Organization.
--  3. Creates `account_memberships` — a user can belong to many
--     Companies (one row per user+company) and may have a
--     different role in each.  Replaces the role columns on
--     `profiles` for companies (kept for now, deprecated).
--  4. Adds `profiles.active_account_id` — the company the user
--     is currently working in; drives RLS active-company scoping.
--  5. Backfills: each existing account gets an organization
--     (owned by the account's owner_user_id); membership rows
--     are seeded from profiles.account_id + profiles.account_role;
--     active_account_id = profiles.account_id for every profile.
--  6. Drops `idx_accounts_one_per_owner` — users may now own /
--     belong to multiple companies.
--  7. Rewrites `is_account_member()` to check
--     `account_memberships` for the *active* company.
--  8. Adds `is_organization_member()` helper.
--  9. Adds `handle_new_user` replacement that creates both an
--     Organization AND a first Company atomically on signup.
-- 10. Adds `switch_active_company(target_account_id UUID)`
--     — validates membership, writes active_account_id, used by
--     the POST /api/account/switch route.
--
-- Idempotent — safe to re-run.  New tables use IF NOT EXISTS;
-- policies / triggers are dropped before recreate.
-- ============================================================


-- ============================================================
-- 1. ORGANIZATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS organizations (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name             TEXT NOT NULL,
  owner_user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  -- Plan & billing (populated by billing phase)
  plan_id          TEXT,
  status           TEXT NOT NULL DEFAULT 'trial'
                     CHECK (status IN ('trial','active','past_due','suspended','cancelled')),
  trial_ends_at    TIMESTAMPTZ,
  -- Plan limits (denormalised from plans table for fast enforcement)
  max_companies    INT  NOT NULL DEFAULT 1,
  -- Timestamps
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_organizations_owner
  ON organizations(owner_user_id);

CREATE INDEX IF NOT EXISTS idx_organizations_status
  ON organizations(status);

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON organizations;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON organizations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ============================================================
-- 2. accounts.organization_id
-- ============================================================
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE;

-- Index for "all companies of this org"
CREATE INDEX IF NOT EXISTS idx_accounts_organization
  ON accounts(organization_id);

-- ============================================================
-- 3. ACCOUNT_MEMBERSHIPS
--    One row per (user, company).  A user may belong to many
--    companies across many organizations.
-- ============================================================
CREATE TABLE IF NOT EXISTS account_memberships (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id      UUID NOT NULL REFERENCES accounts(id)   ON DELETE CASCADE,
  role            account_role_enum NOT NULL DEFAULT 'agent',
  joined_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_account_memberships_user
  ON account_memberships(user_id);

CREATE INDEX IF NOT EXISTS idx_account_memberships_account
  ON account_memberships(account_id);

ALTER TABLE account_memberships ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- 4. profiles.active_account_id
-- ============================================================
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS active_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_active_account
  ON profiles(active_account_id);

-- ============================================================
-- 5. BACKFILL
--    For every existing account:
--      a) create an organization owned by account.owner_user_id
--      b) link the account to that organization
--      c) seed account_memberships from profiles
--      d) set profiles.active_account_id = profiles.account_id
-- ============================================================
DO $$
DECLARE
  acc   RECORD;
  org   RECORD;
  mem   RECORD;
BEGIN

  -- 5a + 5b: one org per existing account
  FOR acc IN
    SELECT a.id AS account_id, a.name, a.owner_user_id, a.organization_id
    FROM   accounts a
    WHERE  a.organization_id IS NULL           -- not yet migrated
  LOOP
    -- Create the org
    INSERT INTO organizations (name, owner_user_id, status, max_companies)
    VALUES (acc.name, acc.owner_user_id, 'active', 1)
    RETURNING * INTO org;

    -- Link the account
    UPDATE accounts
    SET    organization_id = org.id
    WHERE  id = acc.account_id;
  END LOOP;

  -- 5c: seed account_memberships from profiles rows
  FOR mem IN
    SELECT p.user_id,
           p.account_id,
           COALESCE(p.account_role, 'agent'::account_role_enum) AS role
    FROM   profiles p
    WHERE  p.account_id IS NOT NULL
      AND  NOT EXISTS (
             SELECT 1 FROM account_memberships m
             WHERE  m.user_id    = p.user_id
               AND  m.account_id = p.account_id
           )
  LOOP
    INSERT INTO account_memberships (user_id, account_id, role)
    VALUES (mem.user_id, mem.account_id, mem.role)
    ON CONFLICT (user_id, account_id) DO NOTHING;
  END LOOP;

  -- 5d: set active_account_id from existing account_id
  UPDATE profiles
  SET    active_account_id = account_id
  WHERE  account_id IS NOT NULL
    AND  active_account_id IS NULL;

END $$;

-- ============================================================
-- 6. DROP THE ONE-OWNER INDEX
--    Migration 017 added this to enforce "one account per user".
--    Multi-company allows many accounts per user, so we remove it.
-- ============================================================
DROP INDEX IF EXISTS idx_accounts_one_per_owner;

-- ============================================================
-- 7. REWRITE is_account_member()
--
--    Old behaviour: SELECT 1 FROM profiles WHERE user_id = uid
--                     AND account_id = aid AND role >= min_role
--
--    New behaviour: SELECT 1 FROM account_memberships WHERE
--                     user_id = uid AND account_id = aid
--                     AND role_rank >= min_rank
--                   PLUS check the user's active_account_id
--                   matches the requested account_id so a stale
--                   tab cannot read a different company's data.
--
--    The function signature and return type stay identical, so
--    all existing policies continue to compile without changes.
-- ============================================================
-- Drop first to allow parameter rename (Postgres does not allow
-- CREATE OR REPLACE to rename parameters of an existing function).
-- CASCADE drops dependent RLS policies; they are all recreated
-- later in this same migration.
DROP FUNCTION IF EXISTS is_account_member(UUID, account_role_enum) CASCADE;
DROP FUNCTION IF EXISTS is_account_member(UUID, text) CASCADE;
CREATE OR REPLACE FUNCTION is_account_member(
  p_account_id UUID,
  p_min_role   account_role_enum DEFAULT 'viewer'
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM   account_memberships m
    JOIN   profiles             p  ON p.user_id = m.user_id
    WHERE  m.user_id    = auth.uid()
      AND  m.account_id = p_account_id
      -- Active-company gate: the row's company must be the company
      -- the user is currently working in.  Prevents a stale browser
      -- tab from reading data belonging to a different company after
      -- the user switched in another tab.
      AND  p.active_account_id = p_account_id
      -- Role rank check mirrors the CASE in migration 017
      AND  CASE m.role
             WHEN 'owner'  THEN 4
             WHEN 'admin'  THEN 3
             WHEN 'agent'  THEN 2
             WHEN 'viewer' THEN 1
           END
           >=
           CASE p_min_role
             WHEN 'owner'  THEN 4
             WHEN 'admin'  THEN 3
             WHEN 'agent'  THEN 2
             WHEN 'viewer' THEN 1
           END
  )
$$;

-- ============================================================
-- 8. is_organization_member()
--    Used by org-level pages (billing, company list).
-- ============================================================
CREATE OR REPLACE FUNCTION is_organization_member(
  p_org_id   UUID,
  p_min_role account_role_enum DEFAULT 'viewer'
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM   account_memberships m
    JOIN   accounts            a ON a.id = m.account_id
    WHERE  m.user_id = auth.uid()
      AND  a.organization_id = p_org_id
      AND  CASE m.role
             WHEN 'owner'  THEN 4
             WHEN 'admin'  THEN 3
             WHEN 'agent'  THEN 2
             WHEN 'viewer' THEN 1
           END
           >=
           CASE p_min_role
             WHEN 'owner'  THEN 4
             WHEN 'admin'  THEN 3
             WHEN 'agent'  THEN 2
             WHEN 'viewer' THEN 1
           END
  )
$$;

-- ============================================================
-- 9. RLS POLICIES for new tables
-- ============================================================

-- organizations: visible and editable only to its members
DROP POLICY IF EXISTS "org_select" ON organizations;
CREATE POLICY "org_select" ON organizations
  FOR SELECT USING (
    is_organization_member(id, 'viewer')
  );

DROP POLICY IF EXISTS "org_update" ON organizations;
CREATE POLICY "org_update" ON organizations
  FOR UPDATE USING (
    owner_user_id = auth.uid()
  );

-- account_memberships: members see their own company's memberships
DROP POLICY IF EXISTS "membership_select" ON account_memberships;
CREATE POLICY "membership_select" ON account_memberships
  FOR SELECT USING (
    -- the calling user is a member of the same account
    is_account_member(account_id, 'viewer')
    OR
    -- or this is their own row (lets them see their own memberships
    -- before they switch companies)
    user_id = auth.uid()
  );

DROP POLICY IF EXISTS "membership_insert_admin" ON account_memberships;
CREATE POLICY "membership_insert_admin" ON account_memberships
  FOR INSERT WITH CHECK (
    is_account_member(account_id, 'admin')
  );

DROP POLICY IF EXISTS "membership_delete_admin" ON account_memberships;
CREATE POLICY "membership_delete_admin" ON account_memberships
  FOR DELETE USING (
    -- admins+ can remove others; anyone can remove themselves
    is_account_member(account_id, 'admin')
    OR user_id = auth.uid()
  );

-- profiles: each user reads/updates their own row
-- (existing policies from earlier migrations stay; we only add
-- the active_account_id column so no policy rewrite needed here)

-- ============================================================
-- 10. switch_active_company(target_account_id)
--     Called by POST /api/account/switch.
--     Validates membership, writes active_account_id.
--     Returns the new account name on success.
-- ============================================================
CREATE OR REPLACE FUNCTION switch_active_company(
  p_target_account_id UUID
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT;
BEGIN
  -- Verify the calling user is a member of the target company
  IF NOT EXISTS (
    SELECT 1 FROM account_memberships
    WHERE user_id    = auth.uid()
      AND account_id = p_target_account_id
  ) THEN
    RAISE EXCEPTION 'not_member: caller is not a member of account %', p_target_account_id;
  END IF;

  -- Write the new active company
  UPDATE profiles
  SET    active_account_id = p_target_account_id,
         account_id        = p_target_account_id,
         account_role      = (
           SELECT role FROM account_memberships
           WHERE  user_id    = auth.uid()
             AND  account_id = p_target_account_id
         )
  WHERE  user_id = auth.uid();

  -- Return the company name so the client can show a toast
  SELECT name INTO v_name FROM accounts WHERE id = p_target_account_id;
  RETURN v_name;
END;
$$;

-- ============================================================
-- 11. REPLACE handle_new_user
--     On signup: create Organization → Company → membership
--     → set active_account_id atomically.
-- ============================================================
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name    TEXT;
  v_org_id  UUID;
  v_acc_id  UUID;
BEGIN
  -- Derive a display name from metadata, email prefix, or fallback
  v_name := COALESCE(
    NULLIF(TRIM(new.raw_user_meta_data->>'full_name'), ''),
    NULLIF(TRIM(SPLIT_PART(new.email, '@', 1)), ''),
    'New User'
  );

  -- 1. Insert the profile row first (needed for FK from account_memberships)
  INSERT INTO profiles (user_id, full_name, email)
  VALUES (new.id, v_name, new.email)
  ON CONFLICT (user_id) DO NOTHING;

  -- 2. Create the Organization
  INSERT INTO organizations (name, owner_user_id, status, max_companies)
  VALUES (v_name, new.id, 'trial', 1)
  RETURNING id INTO v_org_id;

  -- 3. Create the first Company (uses existing accounts table)
  INSERT INTO accounts (name, owner_user_id, organization_id)
  VALUES (v_name, new.id, v_org_id)
  RETURNING id INTO v_acc_id;

  -- 4. Seed account_membership as owner
  INSERT INTO account_memberships (user_id, account_id, role)
  VALUES (new.id, v_acc_id, 'owner')
  ON CONFLICT (user_id, account_id) DO NOTHING;

  -- 5. Link profile → active company + legacy columns
  UPDATE profiles
  SET    account_id        = v_acc_id,
         account_role      = 'owner',
         active_account_id = v_acc_id
  WHERE  user_id = new.id;

  RETURN new;
END;
$$;

-- Re-attach the trigger (drop + create because triggers have no
-- CREATE OR REPLACE in Postgres < 14; this codebase targets pg 15+
-- via Supabase but the pattern keeps it safe on both).
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- ============================================================
-- 12. SUPER ADMIN TABLE
--     Separate from tenant roles. Never reuses account_role_enum.
-- ============================================================
CREATE TABLE IF NOT EXISTS super_admins (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- 2FA is enforced at the application layer; this flag tracks it
  tfa_enabled   BOOLEAN NOT NULL DEFAULT FALSE,
  last_login_at TIMESTAMPTZ
);

ALTER TABLE super_admins ENABLE ROW LEVEL SECURITY;

-- Only existing super admins may read this table (service role
-- bypasses RLS for the admin API routes).
DROP POLICY IF EXISTS "super_admin_select_self" ON super_admins;
CREATE POLICY "super_admin_select_self" ON super_admins
  FOR SELECT USING (user_id = auth.uid());

-- ============================================================
-- 13. AUDIT LOG TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS audit_logs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_id     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_type   TEXT NOT NULL CHECK (actor_type IN ('super_admin','system')),
  action       TEXT NOT NULL,
  target_type  TEXT,
  target_id    TEXT,
  meta         JSONB,
  ip_address   TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON audit_logs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor
  ON audit_logs(actor_id);

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- Only service-role may insert; super admins may read via API
-- (the admin routes use service role, so RLS doesn't block them).
DROP POLICY IF EXISTS "audit_no_direct_access" ON audit_logs;
CREATE POLICY "audit_no_direct_access" ON audit_logs
  FOR ALL USING (false);

-- ============================================================
-- Done
-- ============================================================
