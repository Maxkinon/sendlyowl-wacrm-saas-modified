// ============================================================
// stripe.ts — webhook event handler for Stripe
//
// Stripe sends events to POST /api/billing/stripe/webhook.
// We verify the signature using the webhook signing secret,
// then upsert subscription and invoice rows.
//
// Events handled:
//   customer.subscription.created     → upsert subscription
//   customer.subscription.updated     → sync status + plan
//   customer.subscription.deleted     → status = cancelled
//   invoice.payment_succeeded         → invoice paid
//   invoice.payment_failed            → invoice open / past_due
//   invoice.created                   → open invoice row
//
// We do NOT use the Stripe SDK to keep the bundle small.
// Signature verification uses node:crypto directly.
//
// Reference: https://stripe.com/docs/webhooks
// ============================================================

import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Verify Stripe webhook signature.
 * Stripe sends `Stripe-Signature: t=timestamp,v1=hash,...`
 * The signed payload is `${timestamp}.${rawBody}`.
 */
export function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
  toleranceSecs = 300,
): boolean {
  if (!signatureHeader) return false;

  // Parse header
  const parts: Record<string, string[]> = {};
  for (const item of signatureHeader.split(",")) {
    const [k, v] = item.split("=");
    if (k && v) {
      parts[k] = [...(parts[k] ?? []), v];
    }
  }

  const timestamp = parseInt(parts["t"]?.[0] ?? "0", 10);
  const v1Sigs = parts["v1"] ?? [];

  if (!timestamp || v1Sigs.length === 0) return false;

  // Replay-attack guard
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > toleranceSecs) return false;

  const signedPayload = `${timestamp}.${rawBody}`;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(signedPayload)
    .digest("hex");

  return v1Sigs.some((sig) => {
    const a = Buffer.from(sig,      "hex");
    const b = Buffer.from(expected, "hex");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  });
}

// ── Minimal Stripe event shapes ──────────────────────────

interface StripeSubscription {
  id: string;
  customer: string;
  status: string; // trialing|active|incomplete|incomplete_expired|past_due|canceled|unpaid|paused
  items: { data: { price: { id: string; metadata?: { sendly_plan_id?: string } } }[] };
  current_period_start: number;
  current_period_end: number;
  trial_end: number | null;
  cancel_at_period_end: boolean;
  canceled_at: number | null;
  metadata?: { sendly_org_id?: string };
}

interface StripeInvoice {
  id: string;
  subscription?: string;
  customer: string;
  amount_paid: number;
  amount_due: number;
  currency: string;
  status: string; // draft|open|paid|uncollectible|void
  period_start: number;
  period_end: number;
  paid: boolean;
  payment_intent?: string;
  hosted_invoice_url?: string | null;
  invoice_pdf?: string | null;
}

interface StripeEvent {
  id: string;
  type: string;
  data: { object: StripeSubscription | StripeInvoice };
}

function mapStripeStatus(s: string): string {
  switch (s) {
    case "active":    return "active";
    case "trialing":  return "trialing";
    case "past_due":  return "past_due";
    case "unpaid":    return "unpaid";
    case "canceled":  return "cancelled";
    case "incomplete_expired": return "cancelled";
    default:          return "active";
  }
}

function mapStripeInvoiceStatus(s: string): string {
  switch (s) {
    case "paid":           return "paid";
    case "open":           return "open";
    case "void":           return "void";
    case "uncollectible":  return "uncollectible";
    default:               return "open";
  }
}

/** Derive Sendly plan_id from Stripe price metadata or price id. */
function mapStripePlanId(sub: StripeSubscription): string {
  const price = sub.items.data[0]?.price;
  if (!price) return "starter";
  const fromMeta = price.metadata?.sendly_plan_id;
  if (fromMeta) return fromMeta;
  const id = price.id.toLowerCase();
  const match = id.match(/starter|growth|business|enterprise/);
  return match?.[0] ?? "starter";
}

/**
 * Process a parsed Stripe webhook event using the service-role client.
 */
export async function handleStripeEvent(
  event: StripeEvent,
  supabase: SupabaseClient,
): Promise<{ handled: boolean; message: string }> {

  const { type, data } = event;

  // ── Subscription events ──────────────────────────────
  if (type.startsWith("customer.subscription.")) {
    const stripeSub = data.object as StripeSubscription;
    const status    = mapStripeStatus(stripeSub.status);
    const planId    = mapStripePlanId(stripeSub);

    // Find org: first try metadata, then customer_id on subscriptions
    let orgId: string | null = null;

    if (stripeSub.metadata?.sendly_org_id) {
      orgId = stripeSub.metadata.sendly_org_id;
    } else {
      const { data: existing } = await supabase
        .from("subscriptions")
        .select("organization_id")
        .eq("gateway_customer_id", stripeSub.customer)
        .maybeSingle();
      orgId = existing?.organization_id ?? null;
    }

    if (!orgId) {
      console.warn("[stripe] unknown customer:", stripeSub.customer);
      return { handled: false, message: "org not found for customer" };
    }

    await supabase.from("subscriptions").upsert({
      organization_id:         orgId,
      plan_id:                 planId,
      gateway:                 "stripe",
      gateway_subscription_id: stripeSub.id,
      gateway_customer_id:     stripeSub.customer,
      status,
      current_period_start:    new Date(stripeSub.current_period_start * 1000).toISOString(),
      current_period_end:      new Date(stripeSub.current_period_end   * 1000).toISOString(),
      trial_end:               stripeSub.trial_end ? new Date(stripeSub.trial_end * 1000).toISOString() : null,
      cancel_at_period_end:    stripeSub.cancel_at_period_end,
      cancelled_at:            stripeSub.canceled_at ? new Date(stripeSub.canceled_at * 1000).toISOString() : null,
      currency:                "USD",
    }, { onConflict: "organization_id" });

    // Sync org status
    await supabase
      .from("organizations")
      .update({ status: status === "active" || status === "trialing" ? (status === "trialing" ? "trial" : "active") : status === "past_due" ? "past_due" : status === "cancelled" ? "cancelled" : "active" })
      .eq("id", orgId);

    return { handled: true, message: `subscription ${stripeSub.id} → ${status}` };
  }

  // ── Invoice events ────────────────────────────────────
  if (type.startsWith("invoice.")) {
    const stripeInv = data.object as StripeInvoice;

    // Find org via subscription
    let orgId: string | null = null;
    let subRow: { id: string; organization_id: string } | null = null;

    if (stripeInv.subscription) {
      const { data: s } = await supabase
        .from("subscriptions")
        .select("id, organization_id")
        .eq("gateway_subscription_id", stripeInv.subscription)
        .maybeSingle();
      subRow = s;
      orgId  = s?.organization_id ?? null;
    }

    if (!orgId) {
      const { data: s } = await supabase
        .from("subscriptions")
        .select("id, organization_id")
        .eq("gateway_customer_id", stripeInv.customer)
        .maybeSingle();
      subRow = s;
      orgId  = s?.organization_id ?? null;
    }

    if (!orgId) {
      return { handled: false, message: "org not found for invoice customer" };
    }

    const invStatus = mapStripeInvoiceStatus(stripeInv.status);

    await supabase.from("invoices").upsert({
      organization_id:    orgId,
      subscription_id:    subRow?.id ?? null,
      gateway:            "stripe",
      gateway_invoice_id: stripeInv.id,
      gateway_payment_id: stripeInv.payment_intent ?? null,
      amount:             type === "invoice.payment_succeeded" ? stripeInv.amount_paid : stripeInv.amount_due,
      currency:           stripeInv.currency.toUpperCase(),
      status:             invStatus,
      period_start:       new Date(stripeInv.period_start * 1000).toISOString(),
      period_end:         new Date(stripeInv.period_end   * 1000).toISOString(),
      paid_at:            stripeInv.paid ? new Date().toISOString() : null,
      hosted_invoice_url: stripeInv.hosted_invoice_url ?? null,
      invoice_pdf:        stripeInv.invoice_pdf ?? null,
    }, { onConflict: "gateway_invoice_id" });

    // Mark org as past_due if payment fails
    if (type === "invoice.payment_failed") {
      await supabase
        .from("subscriptions")
        .update({ status: "past_due" })
        .eq("organization_id", orgId);
      await supabase
        .from("organizations")
        .update({ status: "past_due" })
        .eq("id", orgId);
    }

    return { handled: true, message: `invoice ${stripeInv.id} → ${invStatus}` };
  }

  return { handled: false, message: `unhandled event: ${type}` };
}
