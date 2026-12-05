-- ============================================================
-- 074_fix_signup_and_function_grants.sql
--
-- 1. Fix handle_new_user. Migrations 061 and 072 inserted the
--    profile before creating the company, but profiles.account_id
--    is NOT NULL (migration 017), so every signup failed with
--    "null value in column account_id of relation profiles".
--    Order is now: organization -> company -> profile -> membership.
--
-- 2. Re-lock internal functions. Migration 073 ran
--    GRANT EXECUTE ON ALL FUNCTIONS ... TO authenticated, which
--    re-opened functions that earlier migrations had restricted to
--    service_role. This restores those restrictions and also locks
--    the service-only functions added in 063, 065, 066 and 071.
--    Every caller of these functions uses the service-role client.
-- ============================================================

-- ------------------------------------------------------------
-- 1. handle_new_user
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name TEXT;
  v_name      TEXT;
  v_org_id    UUID;
  v_acc_id    UUID;
BEGIN
  v_full_name := COALESCE(TRIM(NEW.raw_user_meta_data->>'full_name'), '');
  v_name := COALESCE(
    NULLIF(v_full_name, ''),
    NULLIF(TRIM(SPLIT_PART(NEW.email, '@', 1)), ''),
    'My company'
  );

  -- Organization (the paying tenant)
  INSERT INTO public.organizations (name, owner_user_id, status, max_companies)
  VALUES (v_name, NEW.id, 'trial', 1)
  RETURNING id INTO v_org_id;

  -- Default company
  INSERT INTO public.accounts (name, owner_user_id, organization_id)
  VALUES (v_name, NEW.id, v_org_id)
  RETURNING id INTO v_acc_id;

  -- Profile, created with its company set (account_id is NOT NULL)
  INSERT INTO public.profiles
    (user_id, full_name, email, account_id, account_role, active_account_id)
  VALUES
    (NEW.id, v_full_name, NEW.email, v_acc_id, 'owner', v_acc_id);

  -- Membership
  INSERT INTO public.account_memberships (user_id, account_id, role)
  VALUES (NEW.id, v_acc_id, 'owner')
  ON CONFLICT (user_id, account_id) DO NOTHING;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ------------------------------------------------------------
-- 2. Service-only functions
-- ------------------------------------------------------------
DO $$
DECLARE
  fn TEXT;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    -- restricted by earlier migrations, re-opened by 073
    'public.increment_automation_execution_count(uuid)',
    'public.increment_flow_execution_count(uuid)',
    'public.merge_duplicate_contacts()',
    'public.merge_duplicate_conversations()',
    'public.bump_conversation_on_inbound(uuid, text)',
    'public.create_broadcast_with_recipients(uuid, uuid, text, text, text, integer, uuid[])',
    'public.create_broadcast_with_recipients(uuid, uuid, text, text, text, integer, uuid[], jsonb)',
    'public.create_broadcast_with_recipients(uuid, uuid, text, text, text, integer, uuid[], jsonb[])',
    'public._bcast_bump(uuid, text, integer)',
    'public.recompute_broadcast_counts(uuid)',
    'public.claim_ai_reply_slot(uuid, integer)',
    'public.record_webhook_failure(uuid, integer)',
    'public.enforce_conversation_assignee_membership()',
    'public.list_timed_out_flow_runs(timestamptz, integer)',
    'public.track_conversation_message_times()',
    -- added in 063 / 065 / 066 / 071, never restricted
    'public.increment_usage(uuid, text, integer)',
    'public.requeue_stalled_broadcast_jobs(integer)',
    'public.claim_next_business_app_sync_job(integer)',
    'public.complete_business_app_sync_job(uuid, integer, integer, jsonb)',
    'public.fail_business_app_sync_job(uuid, text, text)',
    'public.enqueue_business_app_sync(uuid, text)',
    'public.platform_health_summary()'
  ]
  LOOP
    -- Skip signatures that do not exist (e.g. an overload a later
    -- migration dropped), so one stale name cannot abort the rest.
    IF to_regprocedure(fn) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
    ELSE
      RAISE NOTICE 'skipped missing function %', fn;
    END IF;
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 3. Table privileges
--    pending_message_statuses is service-only (migration 054);
--    073's blanket table grant re-opened it.
-- ------------------------------------------------------------
REVOKE ALL ON TABLE public.pending_message_statuses FROM anon, authenticated;

-- The pricing page reads plans without a session (RLS policy
-- plans_public_read). anon needs SELECT for that policy to apply.
GRANT SELECT ON public.plans TO anon;
