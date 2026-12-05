// ============================================================
// plans.ts — server-side plan helpers (server components + API routes)
// ============================================================
import { createClient } from "@/lib/supabase/server";
import type { Plan } from "@/types";

/** Load all active plans ordered by sort_order. */
export async function getPlans(): Promise<Plan[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("plans")
    .select("*")
    .eq("is_active", true)
    .order("sort_order", { ascending: true });

  if (error) {
    console.error("[billing/plans] load error:", error);
    return [];
  }
  return (data ?? []) as Plan[];
}

/** Format a minor-unit amount for display. */
export function formatPrice(
  amount: number,
  currency: "INR" | "USD",
): string {
  if (amount < 0) return "Custom";
  if (amount === 0) return "Free";
  const major = amount / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(major);
}

/** Human-readable limit value. -1 → "Unlimited". */
export function fmtLimit(n: number): string {
  if (n < 0) return "Unlimited";
  return n.toLocaleString("en-IN");
}
