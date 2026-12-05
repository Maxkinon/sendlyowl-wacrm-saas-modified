-- ============================================================
-- 071_scale_prep.sql
--
-- Performance indexes and PostgreSQL tuning for production scale:
--   - 2M contacts per tenant
--   - 500 products per tenant
--   - High message volume (3k+/day platform-wide)
--   - Multiple concurrent tenants
--
-- Section A: Composite covering indexes for the most common
--            query shapes (account_id prefix on every index)
-- Section B: Partial indexes for hot filtered paths
-- Section C: PostgreSQL configuration hints (applied via
--            ALTER SYSTEM — requires superuser in production;
--            safe to skip on managed Supabase)
-- Section D: Table maintenance settings (autovacuum tuning
--            for append-heavy tables)
-- Section E: Functions for large-contact operations
-- ============================================================

-- ============================================================
-- A. Composite covering indexes
-- ============================================================

-- Contacts: sorted by name for the contact list (most common view)
CREATE INDEX IF NOT EXISTS idx_contacts_account_name_id
  ON contacts(account_id, name, id);

-- Contacts: phone lookup for inbound webhook dedup + search
-- (phone may be NULL for channel contacts — partial index avoids
--  NULLs consuming unnecessary B-tree pages)
CREATE INDEX IF NOT EXISTS idx_contacts_account_phone_id
  ON contacts(account_id, phone, id)
  WHERE phone IS NOT NULL;

-- Contacts: channel identity (Instagram / Messenger) — already in
-- migration 070 as UNIQUE; this covering version adds `name` for
-- faster contact-list rendering without a table heap fetch
CREATE INDEX IF NOT EXISTS idx_contacts_channel_covering
  ON contacts(account_id, channel_type, external_id, name, id)
  WHERE external_id IS NOT NULL;

-- Conversations: the inbox sorts by last_message_at DESC — the
-- existing idx_conversations_account only has account_id.
-- This composite makes the ORDER BY + LIMIT cheap without a sort step.
CREATE INDEX IF NOT EXISTS idx_conversations_account_last_message
  ON conversations(account_id, last_message_at DESC NULLS LAST, id);

-- Conversations: open-only view (the default inbox tab)
CREATE INDEX IF NOT EXISTS idx_conversations_account_open
  ON conversations(account_id, last_message_at DESC NULLS LAST)
  WHERE status = 'open';

-- Messages: loading a thread is always latest-first; the existing
-- idx_messages_conversation covers conversation_id only.
-- Add created_at DESC so Postgres doesn't sort after the index scan.
CREATE INDEX IF NOT EXISTS idx_messages_conversation_desc
  ON messages(conversation_id, created_at DESC);

-- Messages: inbound messages only (for session window queries)
CREATE INDEX IF NOT EXISTS idx_messages_inbound
  ON messages(conversation_id, created_at DESC)
  WHERE sender_type = 'customer';

-- Broadcast recipients: status breakdown for broadcast results page
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_broadcast_status
  ON broadcast_recipients(broadcast_id, status);

-- Broadcast recipients: pending fan-out (broadcast worker hot path)
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_pending
  ON broadcast_recipients(broadcast_id, id)
  WHERE status = 'pending';

-- Contact notes: used in contact detail sidebar
CREATE INDEX IF NOT EXISTS idx_contact_notes_contact_created
  ON contact_notes(contact_id, created_at DESC);

-- Deals: pipeline board — open deals ordered by value
CREATE INDEX IF NOT EXISTS idx_deals_stage_active
  ON deals(stage_id, value DESC)
  WHERE status = 'active';

-- Products: price sort for catalog
CREATE INDEX IF NOT EXISTS idx_products_account_price
  ON products(account_id, price ASC)
  WHERE is_active = true;

-- Tickets: open tickets for the agent list (most common filter)
CREATE INDEX IF NOT EXISTS idx_tickets_account_open
  ON tickets(account_id, created_at DESC)
  WHERE status IN ('open', 'pending');

-- Platform tickets: super admin inbox
CREATE INDEX IF NOT EXISTS idx_platform_tickets_open
  ON platform_tickets(created_at DESC)
  WHERE status IN ('open', 'in_progress');

-- ============================================================
-- B. Full-text search indexes (trigram)
-- ============================================================

-- Contacts: name search is the #1 inbox filter.
-- The existing idx_contacts_account_phone_id doesn't cover name ILIKE.
-- A GIN trigram index on name makes ILIKE fast at 2M rows.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_contacts_name_trigram
  ON contacts USING gin (name gin_trgm_ops);

-- Conversations last_message_text (search in inbox)
CREATE INDEX IF NOT EXISTS idx_conversations_last_message_trigram
  ON conversations USING gin (last_message_text gin_trgm_ops)
  WHERE last_message_text IS NOT NULL;

-- ============================================================
-- C. Table statistics tuning
--
-- Postgres's default statistics target (100) underestimates
-- cardinality for high-row-count tables, leading the planner to
-- choose sequential scans. Raise it for the two largest tables.
-- ============================================================

ALTER TABLE contacts       ALTER COLUMN account_id SET STATISTICS 500;
ALTER TABLE contacts       ALTER COLUMN phone       SET STATISTICS 500;
ALTER TABLE messages       ALTER COLUMN conversation_id SET STATISTICS 500;
ALTER TABLE messages       ALTER COLUMN created_at  SET STATISTICS 500;
ALTER TABLE conversations  ALTER COLUMN account_id  SET STATISTICS 300;
ALTER TABLE conversations  ALTER COLUMN last_message_at SET STATISTICS 300;

-- ============================================================
-- D. Autovacuum tuning for append-heavy tables
--
-- messages and broadcast_recipients are write-heavy: rows are
-- inserted but rarely UPDATEd (status changes are the exception).
-- Lower scale_factor so autovacuum runs more frequently and dead
-- tuples don't bloat the table.
-- ============================================================

ALTER TABLE messages SET (
  autovacuum_vacuum_scale_factor = 0.01,  -- trigger at 1% dead tuples
  autovacuum_analyze_scale_factor = 0.005
);

ALTER TABLE broadcast_recipients SET (
  autovacuum_vacuum_scale_factor = 0.01,
  autovacuum_analyze_scale_factor = 0.005
);

ALTER TABLE contacts SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.01
);

-- ============================================================
-- E. Utility functions for large-scale operations
-- ============================================================

-- Paginated contact export — returns a page of contacts with their
-- tags in a single query, ordered by id for stable cursor pagination.
-- Called by the CSV-export worker; avoids loading 2M rows at once.
CREATE OR REPLACE FUNCTION export_contacts_page(
  p_account_id UUID,
  p_after_id   UUID DEFAULT NULL,
  p_limit      INTEGER DEFAULT 1000
)
RETURNS TABLE (
  id         UUID,
  name       TEXT,
  phone      TEXT,
  email      TEXT,
  company    TEXT,
  created_at TIMESTAMPTZ,
  tags       TEXT
)
LANGUAGE sql STABLE PARALLEL SAFE
AS $$
  SELECT
    c.id,
    c.name,
    c.phone,
    c.email,
    c.company,
    c.created_at,
    string_agg(t.name, ', ' ORDER BY t.name) AS tags
  FROM contacts c
  LEFT JOIN contact_tags ct ON ct.contact_id = c.id
  LEFT JOIN tags t ON t.id = ct.tag_id AND t.account_id = c.account_id
  WHERE c.account_id = p_account_id
    AND (p_after_id IS NULL OR c.id > p_after_id)
  GROUP BY c.id, c.name, c.phone, c.email, c.company, c.created_at
  ORDER BY c.id
  LIMIT p_limit;
$$;

-- Platform health summary (used by /api/health/detailed endpoint)
CREATE OR REPLACE FUNCTION platform_health_summary()
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
  SELECT jsonb_build_object(
    'organizations',      (SELECT count(*) FROM organizations),
    'accounts',           (SELECT count(*) FROM accounts),
    'contacts',           (SELECT count(*) FROM contacts),
    'conversations',      (SELECT count(*) FROM conversations),
    'messages',           (SELECT count(*) FROM messages),
    'broadcast_jobs_pending',
                          (SELECT count(*) FROM broadcast_jobs WHERE status = 'pending'),
    'platform_tickets_open',
                          (SELECT count(*) FROM platform_tickets WHERE status IN ('open','in_progress')),
    'sampled_at',         NOW()
  );
$$;
