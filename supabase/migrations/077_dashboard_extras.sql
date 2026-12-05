-- ============================================================
-- 077_dashboard_extras.sql
--
-- Extra numbers for the Bento overview that dashboard_overview()
-- (migration 059) does not return:
--   * ticket summary (open / pending / unassigned / new / resolved)
--   * traffic per channel (WhatsApp / Instagram / Messenger)
--   * chats today, total and per channel
--
-- Same caller resolution, range validation and period start as
-- dashboard_overview, so both functions describe the same window.
-- Conversations with no channel_type are WhatsApp (the original
-- channel; migration 070 only sets channel_type for new channels).
-- ============================================================

CREATE OR REPLACE FUNCTION public.dashboard_extras(
  p_days INTEGER,
  p_tz   TEXT DEFAULT 'UTC'
) RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account  UUID;
  v_tz       TEXT := 'UTC';
  v_now      TIMESTAMPTZ := now();
  v_start    TIMESTAMPTZ;
  v_today    TIMESTAMPTZ;
  v_tickets  JSONB;
  v_channels JSONB;
  v_today_j  JSONB;
BEGIN
  SELECT p.account_id INTO v_account
  FROM profiles p
  WHERE p.user_id = auth.uid();
  IF v_account IS NULL THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;
  IF p_days IS NULL OR p_days NOT IN (1, 7, 30, 90) THEN
    RAISE EXCEPTION 'p_days must be one of 1, 7, 30, 90' USING ERRCODE = '22023';
  END IF;
  IF p_tz IS NOT NULL THEN
    BEGIN
      PERFORM v_now AT TIME ZONE p_tz;
      v_tz := p_tz;
    EXCEPTION WHEN invalid_parameter_value THEN
      v_tz := 'UTC';
    END;
  END IF;

  v_today := date_trunc('day', v_now AT TIME ZONE v_tz) AT TIME ZONE v_tz;
  v_start := (date_trunc('day', v_now AT TIME ZONE v_tz) - make_interval(days => p_days - 1)) AT TIME ZONE v_tz;

  -- Tickets
  SELECT jsonb_build_object(
    'open',       count(*) FILTER (WHERE t.status = 'open'),
    'pending',    count(*) FILTER (WHERE t.status = 'pending'),
    'unassigned', count(*) FILTER (WHERE t.status IN ('open', 'pending') AND t.assignee_id IS NULL),
    'newInPeriod',      count(*) FILTER (WHERE t.created_at >= v_start),
    'resolvedInPeriod', count(*) FILTER (WHERE t.resolved_at >= v_start AND t.status IN ('resolved', 'closed'))
  )
  INTO v_tickets
  FROM tickets t
  WHERE t.account_id = v_account;

  -- Traffic per channel in the period
  WITH per_channel AS (
    SELECT
      COALESCE(c.channel_type, 'whatsapp') AS channel,
      count(DISTINCT m.conversation_id)    AS conversations,
      count(*) FILTER (WHERE m.sender_type = 'customer') AS inbound,
      count(DISTINCT m.conversation_id) FILTER (WHERE m.created_at >= v_today) AS today
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account
      AND m.created_at >= v_start
    GROUP BY 1
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'channel', channel,
      'conversations', conversations,
      'inbound', inbound,
      'today', today
    ) ORDER BY conversations DESC), '[]'::jsonb)
  INTO v_channels
  FROM per_channel;

  -- Chats today (a conversation counts once even if it spans channels)
  SELECT jsonb_build_object(
    'total', count(DISTINCT m.conversation_id)
  )
  INTO v_today_j
  FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  WHERE c.account_id = v_account
    AND m.created_at >= v_today;

  RETURN jsonb_build_object(
    'days', p_days,
    'periodStart', v_start,
    'tickets', v_tickets,
    'channels', v_channels,
    'chatsToday', v_today_j
  );
END;
$$;

ALTER FUNCTION public.dashboard_extras(INTEGER, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dashboard_extras(INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dashboard_extras(INTEGER, TEXT) TO authenticated;
