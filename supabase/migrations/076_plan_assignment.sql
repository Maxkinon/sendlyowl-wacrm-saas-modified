-- ============================================================
-- 076_plan_assignment.sql
--
-- 1. apply_plan_to_org(org, plan): copies a plan's limits onto an
--    organization. Organizations keep their own copy of the limits
--    (migration 063); until now the only path that refreshed them was
--    the subscription trigger, so there was no way for a super admin
--    to move a tenant onto a plan, and no way to push edited plan
--    limits to existing tenants.
--
-- 2. New signups start on the Starter plan's trial. handle_new_user
--    (074) never set plan_id, so new organizations got the column
--    defaults (1000 messages, 500 contacts, ...) which match no plan.
--    Organizations already created that way are backfilled.
--
-- 3. check_usage_limit() answered for any organization id. It now
--    returns NULL (treated as "not allowed") unless the caller is a
--    member of the organization or the service role.
-- ============================================================

-- ------------------------------------------------------------
-- 1. apply_plan_to_org
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_plan_to_org(
  p_org_id  UUID,
  p_plan_id TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  p plans%ROWTYPE;
BEGIN
  SELECT * INTO p FROM plans WHERE id = p_plan_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan % does not exist', p_plan_id USING ERRCODE = '22023';
  END IF;

  UPDATE organizations
  SET plan_id        = p.id,
      max_companies  = p.max_companies,
      max_seats      = p.max_seats,
      max_channels   = p.max_channels,
      max_contacts   = p.max_contacts,
      max_messages   = p.max_messages,
      max_ai_replies = p.max_ai_replies,
      max_products   = p.max_products
  WHERE id = p_org_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organization % does not exist', p_org_id USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_plan_to_org(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_plan_to_org(UUID, TEXT) TO service_role;

-- ------------------------------------------------------------
-- 2. handle_new_user: start on the Starter trial
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name  TEXT;
  v_name       TEXT;
  v_org_id     UUID;
  v_acc_id     UUID;
  v_trial_days INTEGER;
BEGIN
  v_full_name := COALESCE(TRIM(NEW.raw_user_meta_data->>'full_name'), '');
  v_name := COALESCE(
    NULLIF(v_full_name, ''),
    NULLIF(TRIM(SPLIT_PART(NEW.email, '@', 1)), ''),
    'My company'
  );

  SELECT trial_days INTO v_trial_days FROM plans WHERE id = 'starter';

  INSERT INTO public.organizations (name, owner_user_id, status, max_companies, trial_ends_at)
  VALUES (
    v_name, NEW.id, 'trial', 1,
    CASE WHEN COALESCE(v_trial_days, 0) > 0
         THEN NOW() + make_interval(days => v_trial_days) END
  )
  RETURNING id INTO v_org_id;

  -- Copy the Starter limits when the plan exists (it is seeded by 063).
  IF v_trial_days IS NOT NULL THEN
    PERFORM public.apply_plan_to_org(v_org_id, 'starter');
  END IF;

  INSERT INTO public.accounts (name, owner_user_id, organization_id)
  VALUES (v_name, NEW.id, v_org_id)
  RETURNING id INTO v_acc_id;

  INSERT INTO public.profiles
    (user_id, full_name, email, account_id, account_role, active_account_id)
  VALUES
    (NEW.id, v_full_name, NEW.email, v_acc_id, 'owner', v_acc_id);

  INSERT INTO public.account_memberships (user_id, account_id, role)
  VALUES (NEW.id, v_acc_id, 'owner')
  ON CONFLICT (user_id, account_id) DO NOTHING;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.handle_new_user() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- Backfill organizations created without a plan
DO $$
DECLARE
  o RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM plans WHERE id = 'starter') THEN
    FOR o IN SELECT id FROM organizations WHERE plan_id IS NULL LOOP
      PERFORM public.apply_plan_to_org(o.id, 'starter');
    END LOOP;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 3. check_usage_limit: members (or the service role) only
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_usage_limit(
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
    AND  (auth.role() = 'service_role' OR is_organization_member(p_org_id, 'viewer'))
$$;

GRANT EXECUTE ON FUNCTION public.check_usage_limit(UUID, TEXT) TO authenticated, service_role;
