// ============================================================
// GET /api/billing
//
// Returns the calling org's subscription, invoices (last 12),
// current-period usage, the org's own plan/trial, and the active
// plans to offer. Used by the billing page.
// ============================================================

import { NextResponse } from "next/server";
import { getCurrentAccount, toErrorResponse } from "@/lib/auth/account";

export async function GET() {
  try {
    const ctx = await getCurrentAccount();

    // Resolve org
    const { data: acc } = await ctx.supabase
      .from("accounts")
      .select("organization_id")
      .eq("id", ctx.accountId)
      .maybeSingle();

    const orgId = acc?.organization_id;
    if (!orgId) {
      return NextResponse.json({ error: "Organization not found." }, { status: 404 });
    }

    // Subscription + plan in one query
    const { data: sub } = await ctx.supabase
      .from("subscriptions")
      .select("*, plans(*)")
      .eq("organization_id", orgId)
      .maybeSingle();

    // Last 12 invoices
    const { data: invoices } = await ctx.supabase
      .from("invoices")
      .select("*")
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false })
      .limit(12);

    // Current usage via RPC
    const { data: usageRows } = await ctx.supabase.rpc("get_current_usage", {
      p_org_id: orgId,
    });
    const usage = Array.isArray(usageRows) ? usageRows[0] : usageRows;

    // The organization's own plan + trial. A tenant on a trial (or on a
    // plan a super admin assigned) has no gateway subscription yet.
    const { data: organization } = await ctx.supabase
      .from("organizations")
      .select("plan_id, status, trial_ends_at")
      .eq("id", orgId)
      .maybeSingle();

    // Plans offered on the billing page. Read from the database so edits
    // made in the super admin console show up here.
    const { data: plans } = await ctx.supabase
      .from("plans")
      .select("*")
      .eq("is_active", true)
      .order("sort_order", { ascending: true });

    return NextResponse.json({
      subscription: sub   ?? null,
      invoices:     invoices ?? [],
      usage:        usage ?? null,
      organization: organization ?? null,
      plans:        plans ?? [],
    });

  } catch (err) {
    return toErrorResponse(err);
  }
}
