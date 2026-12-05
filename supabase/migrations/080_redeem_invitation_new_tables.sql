-- ============================================================
-- 080_redeem_invitation_new_tables.sql
--
-- redeem_invitation() deletes the caller's old, empty solo company
-- when they join another one. Two fixes:
--
--   1. The "old company has data" check now covers the tables added
--      in 078/079 (orders, order_items, order_counters, bookings,
--      inbound_webhooks, webhook_deliveries, account_integrations),
--      so joining a team can never delete those.
--   2. The account_memberships check ignores the caller's own row.
--      handle_new_user() (migration 074) creates that row for every
--      signup, so the old check always found "data" and every
--      invitation failed with "Your account already contains data".
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts                     WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations      WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts         WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations        WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs    WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcast_jobs     WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM business_app_sync_jobs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM products           WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM product_variants   WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tickets            WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ticket_messages    WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM channels           WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows              WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs          WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines          WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals              WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates  WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags               WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields      WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes      WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config    WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys           WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints  WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies      WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications      WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs         WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks    WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log           WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM orders             WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM order_items        WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM order_counters     WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM bookings           WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM inbound_webhooks   WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_deliveries WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM account_integrations WHERE account_id = v_old_account_id
    -- The caller's own membership row (created at signup) is not
    -- "data"; any other member's row is.
    UNION ALL SELECT 1 FROM account_memberships WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  -- Move the user to the invited account
  UPDATE profiles
  SET account_id        = v_inv.account_id,
      account_role      = v_inv.role,
      active_account_id = v_inv.account_id
  WHERE user_id = v_caller_id;

  -- Seed account_memberships for the new account (migration 061)
  INSERT INTO account_memberships (user_id, account_id, role)
  VALUES (v_caller_id, v_inv.account_id, v_inv.role)
  ON CONFLICT (user_id, account_id)
  DO UPDATE SET role = EXCLUDED.role;

  UPDATE account_invitations
  SET accepted_at         = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  -- Deleting the old account also cascades to its account_memberships row
  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
