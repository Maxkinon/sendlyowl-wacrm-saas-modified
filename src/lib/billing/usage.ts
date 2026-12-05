// ============================================================
// usage.ts — load current usage + limits for a user's organization
// ============================================================
import { createClient } from "@/lib/supabase/server";
import type { UsageCounters } from "@/types";

/**
 * Load current usage + limits from the caller's org.
 * Returns null if the caller has no org or the query fails.
 * RLS enforces that the caller is a member of the org.
 */
export async function getCurrentUsage(): Promise<UsageCounters | null> {
  const supabase = await createClient();

  // Get the calling user's org
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("account_id")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!profile?.account_id) return null;

  const { data: account } = await supabase
    .from("accounts")
    .select("organization_id")
    .eq("id", profile.account_id)
    .maybeSingle();

  if (!account?.organization_id) return null;

  // Call the DB function which enforces RLS membership
  const { data, error } = await supabase.rpc("get_current_usage", {
    p_org_id: account.organization_id,
  });

  if (error) {
    console.error("[billing/usage] get_current_usage error:", error);
    return null;
  }

  // The RPC returns a single-row resultset as an array
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;

  return {
    messages_sent: row.messages_sent ?? 0,
    ai_replies: row.ai_replies ?? 0,
    contacts_total: row.contacts_total ?? 0,
    companies_total: row.companies_total ?? 0,
    max_messages: row.max_messages ?? 0,
    max_ai_replies: row.max_ai_replies ?? 0,
    max_contacts: row.max_contacts ?? 0,
    max_companies: row.max_companies ?? 0,
    period_start: row.period_start,
    period_end: row.period_end,
  };
}

/**
 * Check if the org is within its limit for a given counter.
 * Used by send / AI routes before spending quota.
 */
export async function checkUsageLimit(
  orgId: string,
  counter: "messages_sent" | "ai_replies",
): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("check_usage_limit", {
    p_org_id: orgId,
    p_counter: counter,
  });
  if (error) {
    console.error("[billing/usage] check_usage_limit error:", error);
    return false;
  }
  return data === true;
}
