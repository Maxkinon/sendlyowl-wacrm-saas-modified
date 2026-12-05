-- ============================================================
-- 069_tickets.sql
--
-- Support tickets (section L of the breakdown doc):
--
--   Level 2 (core): `tickets` — tenant-managed tickets for the
--   tenant's own customers, created from a WhatsApp conversation.
--   account_id-scoped (per company), linked to contact +
--   conversation, with replies and internal notes.
--
--   Level 1 (platform): `platform_tickets` — a tenant raises a
--   support ticket to the Sendly team. org-scoped; readable by
--   super admins and the org's own members.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ------------------------------------------------------------
-- Level 2 — customer tickets (per company)
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS tickets (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  contact_id       UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id  UUID REFERENCES conversations(id) ON DELETE SET NULL,

  subject          TEXT NOT NULL,
  description      TEXT,

  category         TEXT NOT NULL DEFAULT 'general'
                     CHECK (category IN ('general', 'billing', 'technical', 'order', 'complaint', 'feature_request')),
  priority         TEXT NOT NULL DEFAULT 'medium'
                     CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status           TEXT NOT NULL DEFAULT 'open'
                     CHECK (status IN ('open', 'pending', 'resolved', 'closed')),

  assignee_id      UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at      TIMESTAMPTZ
);

CREATE INDEX idx_tickets_account_status
  ON tickets(account_id, status, created_at DESC);

CREATE INDEX idx_tickets_account_contact
  ON tickets(account_id, contact_id);

CREATE INDEX idx_tickets_account_assignee
  ON tickets(account_id, assignee_id)
  WHERE assignee_id IS NOT NULL;

CREATE INDEX idx_tickets_subject_trigram
  ON tickets USING gin (subject gin_trgm_ops);

-- updated_at trigger
CREATE OR REPLACE FUNCTION set_tickets_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_updated_at ON tickets;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON tickets
  FOR EACH ROW EXECUTE FUNCTION set_tickets_updated_at();

-- ------------------------------------------------------------
-- Ticket messages — replies + internal notes
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ticket_messages (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id    UUID NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  account_id   UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  author_id    UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  body         TEXT NOT NULL,
  is_internal  BOOLEAN NOT NULL DEFAULT false,  -- true = internal note

  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ticket_messages_ticket
  ON ticket_messages(ticket_id, created_at ASC);

CREATE INDEX idx_ticket_messages_account
  ON ticket_messages(account_id);

-- ------------------------------------------------------------
-- Level 1 — platform support tickets (tenant → Sendly team)
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS platform_tickets (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  created_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  subject          TEXT NOT NULL,
  description      TEXT NOT NULL,

  category         TEXT NOT NULL DEFAULT 'general'
                     CHECK (category IN ('general', 'billing', 'technical', 'feature_request')),
  priority         TEXT NOT NULL DEFAULT 'medium'
                     CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status           TEXT NOT NULL DEFAULT 'open'
                     CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),

  resolution       TEXT,  -- Sendly team's answer/notes

  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at      TIMESTAMPTZ
);

CREATE INDEX idx_platform_tickets_status
  ON platform_tickets(status, created_at DESC);

CREATE INDEX idx_platform_tickets_org
  ON platform_tickets(organization_id);

-- ------------------------------------------------------------
-- RLS — Level 2 (tickets)
-- ------------------------------------------------------------

ALTER TABLE tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE ticket_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tickets_select" ON tickets;
CREATE POLICY "tickets_select" ON tickets
  FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS "tickets_insert" ON tickets;
CREATE POLICY "tickets_insert" ON tickets
  FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "tickets_update" ON tickets;
CREATE POLICY "tickets_update" ON tickets
  FOR UPDATE
  USING (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "tickets_delete" ON tickets;
CREATE POLICY "tickets_delete" ON tickets
  FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Ticket messages follow the parent ticket's account
DROP POLICY IF EXISTS "ticket_messages_select" ON ticket_messages;
CREATE POLICY "ticket_messages_select" ON ticket_messages
  FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS "ticket_messages_insert" ON ticket_messages;
CREATE POLICY "ticket_messages_insert" ON ticket_messages
  FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "ticket_messages_update" ON ticket_messages;
CREATE POLICY "ticket_messages_update" ON ticket_messages
  FOR UPDATE
  USING (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS "ticket_messages_delete" ON ticket_messages;
CREATE POLICY "ticket_messages_delete" ON ticket_messages
  FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- RLS — Level 1 (platform_tickets)
--
-- Org members can see + create tickets for their own org.
-- Only super admins (service role) can update/resolve them.
-- The org-scoped read needs an org membership helper: we reuse
-- is_account_member on ANY of the org's companies via a small
-- SQL function.
-- ------------------------------------------------------------

ALTER TABLE platform_tickets ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION is_org_member(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM account_memberships m
    JOIN accounts a ON a.id = m.account_id
    WHERE a.organization_id = p_org_id
      AND m.user_id = auth.uid()
  );
$$;

DROP POLICY IF EXISTS "platform_tickets_select" ON platform_tickets;
CREATE POLICY "platform_tickets_select" ON platform_tickets
  FOR SELECT
  USING (is_org_member(organization_id));

DROP POLICY IF EXISTS "platform_tickets_insert" ON platform_tickets;
CREATE POLICY "platform_tickets_insert" ON platform_tickets
  FOR INSERT
  WITH CHECK (is_org_member(organization_id));

-- No UPDATE/DELETE policies for authenticated users:
-- the super admin (service role) manages status/resolution,
-- bypassing RLS entirely.
