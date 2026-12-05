-- ============================================================
-- 073_fix_grants.sql
--
-- Grant table permissions that Supabase's hosted environment
-- requires explicitly. Without these the trigger SECURITY
-- DEFINER function cannot INSERT/UPDATE rows on behalf of the
-- new user, causing "Database error saving new user" on signup.
-- ============================================================

-- Core tables needed by handle_new_user trigger
GRANT ALL ON public.profiles            TO service_role, authenticated, postgres;
GRANT ALL ON public.organizations       TO service_role, authenticated, postgres;
GRANT ALL ON public.accounts            TO service_role, authenticated, postgres;
GRANT ALL ON public.account_memberships TO service_role, authenticated, postgres;

-- Sequence grants (needed for gen_random_uuid and serial PKs)
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO service_role, authenticated, postgres;

-- All other domain tables — grant to service_role for server routes
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO postgres;

-- Allow authenticated users to read/write their own rows
-- (RLS policies control what they can actually do)
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;

-- Sequences
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role, authenticated, postgres;

-- Functions
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role, authenticated, postgres;
