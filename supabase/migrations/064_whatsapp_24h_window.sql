-- ============================================================
-- Migration 064: 24-hour WhatsApp messaging window
-- ============================================================
-- WhatsApp enforces a 24-hour service window: free-form messages
-- (text, media, interactive) can only be sent within 24 hours of
-- the customer's last inbound message. After that window closes,
-- businesses can only send approved template messages (which re-
-- open the window once the customer replies).
--
-- This migration adds two columns to track the session window:
--   • last_customer_message_at — timestamp of the most recent
--     customer-sent message (not outbound messages)
--   • session_expires_at — last_customer_message_at + 24 hours
--
-- The webhook updates these on every inbound message. The send
-- core checks session_expires_at before attempting to send non-
-- template messages and returns a 400 if the window has closed.
--
-- Backfill: Existing conversations get NULL (unknown). They'll be
-- populated on the next inbound message. Until then, enforcement
-- treats NULL as "open" (permissive) so existing flows don't break.
-- ============================================================

-- Add session window tracking columns
ALTER TABLE conversations
  ADD COLUMN last_customer_message_at TIMESTAMPTZ,
  ADD COLUMN session_expires_at TIMESTAMPTZ;

COMMENT ON COLUMN conversations.last_customer_message_at IS
  'Timestamp of the most recent message sent BY the customer (not agent). Used to track the 24-hour WhatsApp messaging window.';

COMMENT ON COLUMN conversations.session_expires_at IS
  'last_customer_message_at + 24 hours. After this timestamp, only template messages can be sent until the customer replies again.';

-- Index for cron jobs that may want to find conversations with
-- expiring or expired sessions (e.g. automated "session closing"
-- warnings sent 23 hours after last customer message).
CREATE INDEX idx_conversations_session_expires
  ON conversations (session_expires_at)
  WHERE session_expires_at IS NOT NULL;

-- ============================================================
-- Update bump_conversation_on_inbound to set session window
-- ============================================================
-- The existing RPC increments unread_count and updates the last
-- message summary. Add the session window update here so the
-- webhook can call a single function instead of two round-trips.

CREATE OR REPLACE FUNCTION bump_conversation_on_inbound(
  p_conversation_id UUID,
  p_last_message_text TEXT
) RETURNS VOID AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_session_expires TIMESTAMPTZ := v_now + INTERVAL '24 hours';
BEGIN
  UPDATE conversations
  SET
    unread_count = unread_count + 1,
    last_message_text = p_last_message_text,
    last_message_at = v_now,
    updated_at = v_now,
    -- Update session window on every inbound customer message
    last_customer_message_at = v_now,
    session_expires_at = v_session_expires
  WHERE id = p_conversation_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

COMMENT ON FUNCTION bump_conversation_on_inbound IS
  'Increment unread count, update last message summary, and refresh the 24-hour messaging window. Called by the webhook for every inbound customer message.';

