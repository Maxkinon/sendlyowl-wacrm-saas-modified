-- ============================================================
-- 072_fix_handle_new_user.sql
--
-- Fixes the handle_new_user trigger that caused
-- "Database error saving new user" on signup.
--
-- Root cause: profiles INSERT used `role` column (original schema)
-- but the correct column added by migration 017 is `account_role`.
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

  -- 1. Insert the profile row (no `role` column — that is `account_role`
  --    added later by migration 017 and set in step 5 below)
  INSERT INTO profiles (user_id, full_name, email)
  VALUES (new.id, v_name, new.email)
  ON CONFLICT (user_id) DO NOTHING;

  -- 2. Create the Organization
  INSERT INTO organizations (name, owner_user_id, status, max_companies)
  VALUES (v_name, new.id, 'trial', 1)
  RETURNING id INTO v_org_id;

  -- 3. Create the first Company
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

-- Re-attach trigger
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_user();
