// ============================================================
// razorpay.ts — webhook event handler for Razorpay
//
// Razorpay sends events to POST /api/billing/razorpay/webhook.
// We verify the HMAC-SHA256 signature, then upsert subscription
// and invoice rows.
//
// Relevant Razorpay events we handle:
//   subscription.activated   → status = active
//   subscription.charged     → create/update invoice as paid
//   subscription.pending     → status = past_due
//   subscription.halted      → status = past_due
//   subscription.cancelled   → status = cancelled
//   subscription.completed   → status = cancelled
//   payment.captured         → update invoice paid_at
//   payment.failed           → mark invoice open (payment failed)
//
// Reference: https://razorpay.com/docs/webhooks/
// ============================================================

import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Verify Razorpay HMAC-SHA256 webhook signature. */
export function verifyRazorpaySignature(
  rawBody: string,
  signature: string | null,
  secret: string,
): boolean {
  if (!signature) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ── Event payload types (minimal — only fields we use) ──

interface RazorpaySubscriptionPayload {
  id: string;        // sub_xxx
  plan_id: string;
  status: string;    // created | authenticated | active | pending | halted | cancelled | completed | expired
  charge_at?: number;
  start_at?: number;
  end_at?: number;
  customer_id?: string;
  current_start?: number;
  current_end?: number;
}

interface RazorpayPaymentPayload {
  id: string;        // pay_xxx
  subscription_id?: string;
  amount: number;
  currency: string;
  status: string;    // created | authorized | captured | refunded | failed
  invoice_id?: string;
  captured?: boolean;
  error_code?: string | null;
}

interface RazorpayEvent {
  event: string;
  payload: {
    subscription?: { entity: RazorpaySubscriptionPayload };
    payment?:      { entity: RazorpayPaymentPayload };
  };
}

/** Map Razorpay subscription status → our subscription status. */
function mapStatus(rz: string): string {
  switch (rz) {
    case "active":        return "active";
    case "authenticated": return "active";
    case "pending":       return "past_due";
    case "halted":        return "past_due";
    case "cancelled":     return "cancelled";
    case "completed":     return "cancelled";
    case "expired":       return "cancelled";
    default:              return "trialing";
  }
}

/** Pull the Sendly plan_id from the Razorpay plan notes or ID prefix. */
function mapPlanId(razorpayPlanId: string): string {
  // Convention: Razorpay plan notes.sendly_plan_id = 'growth' etc.
  // We fall back to parsing the plan id prefix: plan_starter_* → starter
  const match = razorpayPlanId.toLowerCase().match(/(?:plan_)?(starter|growth|business|enterprise)/);
  return match?.[1] ?? "starter";
}

/**
 * Process a parsed Razorpay webhook event using the service-role
 * Supabase client (bypasses RLS).
 */
export async function handleRazorpayEvent(
  event: RazorpayEvent,
  supabase: SupabaseClient,
): Promise<{ handled: boolean; message: string }> {

  const { event: eventType, payload } = event;
  const sub  = payload.subscription?.entity;
  const pay  = payload.payment?.entity;

  // ── subscription events ────────────────────────────────
  if (eventType.startsWith("subscription.") && sub) {
    const status  = mapStatus(sub.status);
    const planId  = mapPlanId(sub.plan_id);

    // Find the org whose gateway_subscription_id matches
    const { data: existing } = await supabase
      .from("subscriptions")
      .select("id, organization_id")
      .eq("gateway_subscription_id", sub.id)
      .maybeSingle();

    if (!existing) {
      // No subscription row yet — we cannot create one without knowing
      // the org. This happens if the webhook fires before the checkout
      // callback. Log and accept (200) so Razorpay doesn't retry.
      console.warn("[razorpay] unknown subscription:", sub.id);
      return { handled: false, message: "subscription not found in db — skipped" };
    }

    await supabase
      .from("subscriptions")
      .update({
        status,
        plan_id:               planId,
        current_period_start:  sub.current_start ? new Date(sub.current_start * 1000).toISOString() : null,
        current_period_end:    sub.current_end   ? new Date(sub.current_end   * 1000).toISOString() : null,
        cancel_at_period_end:  eventType === "subscription.cancelled",
        cancelled_at:          eventType === "subscription.cancelled" ? new Date().toISOString() : null,
      })
      .eq("id", existing.id);

    // Sync org status too
    await supabase
      .from("organizations")
      .update({ status: status === "active" ? "active" : status === "past_due" ? "past_due" : status })
      .eq("id", existing.organization_id);

    return { handled: true, message: `subscription ${sub.id} → ${status}` };
  }

  // ── payment.captured ───────────────────────────────────
  if (eventType === "payment.captured" && pay) {
    const subId = pay.subscription_id;
    if (!subId) return { handled: false, message: "payment has no subscription_id" };

    const { data: sub2 } = await supabase
      .from("subscriptions")
      .select("id, organization_id, plan_id")
      .eq("gateway_subscription_id", subId)
      .maybeSingle();

    if (!sub2) return { handled: false, message: "subscription not found for payment" };

    // Upsert invoice
    await supabase.from("invoices").upsert({
      organization_id:   sub2.organization_id,
      subscription_id:   sub2.id,
      gateway:           "razorpay",
      gateway_invoice_id: pay.invoice_id ?? `rz_pay_${pay.id}`,
      gateway_payment_id: pay.id,
      amount:            pay.amount,
      currency:          pay.currency.toUpperCase(),
      status:            "paid",
      paid_at:           new Date().toISOString(),
    }, { onConflict: "gateway_invoice_id" });

    // Subscription is now active
    await supabase
      .from("subscriptions")
      .update({ status: "active" })
      .eq("id", sub2.id);

    await supabase
      .from("organizations")
      .update({ status: "active" })
      .eq("id", sub2.organization_id);

    return { handled: true, message: `payment ${pay.id} captured` };
  }

  // ── payment.failed ─────────────────────────────────────
  if (eventType === "payment.failed" && pay) {
    if (pay.invoice_id) {
      await supabase
        .from("invoices")
        .update({ status: "open" })
        .eq("gateway_invoice_id", pay.invoice_id);
    }
    return { handled: true, message: `payment ${pay.id} failed` };
  }

  return { handled: false, message: `unhandled event: ${eventType}` };
}
