// ============================================================
// service.ts — service-role Supabase client
//
// Bypasses RLS entirely. Use ONLY in:
//   - Webhook handlers (billing, Meta)
//   - Background worker jobs
//   - Super admin API routes
//   - Database functions that need to write across RLS boundaries
//
// NEVER expose this client to the browser or return it from a
// server component that handles untrusted input.
// ============================================================

import { createClient } from "@supabase/supabase-js";

/**
 * Creates a Supabase client using the service-role key.
 * This client bypasses Row Level Security.
 *
 * Call once per request — do not cache across requests.
 */
export function createServiceClient() {
  const url     = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key     = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set. " +
      "The service client cannot be created without these env vars.",
    );
  }

  return createClient(url, key, {
    auth: {
      // Disable automatic session storage — service role doesn't
      // need a user session and we don't want it touching cookies.
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
