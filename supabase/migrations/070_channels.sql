-- ============================================================
-- 070_channels.sql
--
-- Channel abstraction + Instagram DM + Facebook Messenger.
--
-- Design: WhatsApp keeps its dedicated whatsapp_config flow
-- untouched (backward compatible). Instagram and Messenger live in
-- a new unified `channels` table that future channels (Telegram,
-- etc.) will also use.
--
-- Changes:
--   1. `channels` — one row per connected non-WhatsApp channel
--   2. contacts.phone becomes nullable (channel contacts have a
--      username / PSID, not a phone number)
--   3. contacts gains channel identity columns
--   4. conversations + messages gain channel columns
-- ============================================================

-- 1. Channels ------------------------------------------------

CREATE TABLE IF NOT EXISTS channels (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  -- 'instagram' | 'messenger' (whatsapp stays in whatsapp_config)
  channel_type     TEXT NOT NULL CHECK (channel_type IN ('instagram', 'messenger')),

  -- Instagram: the Professional/IG account id. Messenger: the Page id.
  external_id      TEXT NOT NULL,

  -- Human display name ("@acme_store", "Acme Page")
  display_name     TEXT,

  -- Encrypted (AES-256-GCM) page access token
  access_token     TEXT NOT NULL,

  -- Webhook verify token (plaintext OK — low-sensitivity, but
  -- encrypt for consistency with whatsapp_config)
  verify_token     TEXT NOT NULL DEFAULT gen_random_uuid()::text,

  status           TEXT NOT NULL DEFAULT 'connected'
                     CHECK (status IN ('connected', 'disconnected')),

  last_webhook_at  TIMESTAMPTZ,

  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- One channel of a type per company
  UNIQUE (account_id, channel_type)
);

CREATE INDEX idx_channels_account
  ON channels(account_id, channel_type, status);

-- updated_at trigger
CREATE OR REPLACE FUNCTION set_channels_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_updated_at ON channels;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON channels
  FOR EACH ROW EXECUTE FUNCTION set_channels_updated_at();

-- 2. contacts: nullable phone + channel identity --------------

ALTER TABLE contacts
  ALTER COLUMN phone DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS channel_type TEXT,
  ADD COLUMN IF NOT EXISTS external_id TEXT;

-- Channel contacts dedupe on (account, channel, external_id)
-- instead of phone. Note: 'account_id' exists post-migration 017.
CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_channel_identity
  ON contacts(account_id, channel_type, external_id)
  WHERE external_id IS NOT NULL;

-- 3. conversations + messages: channel columns ----------------

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS channel_type TEXT,
  ADD COLUMN IF NOT EXISTS channel_id UUID REFERENCES channels(id) ON DELETE SET NULL;

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS channel_type TEXT;

CREATE INDEX IF NOT EXISTS idx_conversations_channel
  ON conversations(account_id, channel_type)
  WHERE channel_type IS NOT NULL;

-- 4. RLS -------------------------------------------------------

ALTER TABLE channels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "channels_select" ON channels;
CREATE POLICY "channels_select" ON channels
  FOR SELECT
  USING (is_account_member(account_id));

DROP POLICY IF EXISTS "channels_insert" ON channels;
CREATE POLICY "channels_insert" ON channels
  FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS "channels_update" ON channels;
CREATE POLICY "channels_update" ON channels
  FOR UPDATE
  USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS "channels_delete" ON channels;
CREATE POLICY "channels_delete" ON channels
  FOR DELETE
  USING (is_account_member(account_id, 'admin'));
