// ============================================================
// POST /api/billing/cancel
//
// Cancels the calling org's active subscription. The subscription
// stays active until the end of the current billing period, then
// reverts to free tier.
// ============================================================

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { createServiceClient } from "@/lib/supabase/service";

export async function POST() {
  try {
    const ctx = await requireRole("admin");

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

    // Load subscription
    const svc = createServiceClient();
    const { data: sub } = await svc
      .from("subscriptions")
      .select("*")
      .eq("organization_id", orgId)
      .maybeSingle();

    if (!sub) {
      return NextResponse.json({ error: "No active subscription." }, { status: 404 });
    }

    if (sub.status === "cancelled") {
      return NextResponse.json({ error: "Subscription is already cancelled." }, { status: 400 });
    }

    // Cancel via gateway
    if (sub.gateway === "razorpay") {
      await cancelRazorpay(sub.gateway_subscription_id);
    } else if (sub.gateway === "stripe") {
      await cancelStripe(sub.gateway_subscription_id);
    }

    // Mark cancelled in DB
    await svc
      .from("subscriptions")
      .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
      .eq("id", sub.id);

    return NextResponse.json({ success: true });

  } catch (err) {
    return toErrorResponse(err);
  }
}

// ── Razorpay ─────────────────────────────────────────────

async function cancelRazorpay(subId: string) {
  const keyId     = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    console.warn("[cancel/razorpay] credentials missing, skipping gateway call");
    return;
  }

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

  // Cancel subscription at period end
  const res = await fetch(`https://api.razorpay.com/v1/subscriptions/${subId}/cancel`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${auth}`,
    },
    body: JSON.stringify({ cancel_at_cycle_end: 1 }),
  });

  if (!res.ok) {
    const err = await res.text();
    console.error("[cancel/razorpay] error:", err);
    throw new Error("Failed to cancel Razorpay subscription.");
  }
}

// ── Stripe ───────────────────────────────────────────────

async function cancelStripe(subId: string) {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    console.warn("[cancel/stripe] STRIPE_SECRET_KEY missing, skipping gateway call");
    return;
  }

  // Cancel at period end
  const params = new URLSearchParams({ cancel_at_period_end: "true" });

  const res = await fetch(`https://api.stripe.com/v1/subscriptions/${subId}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Bearer ${secretKey}`,
    },
    body: params.toString(),
  });

  if (!res.ok) {
    const err = await res.text();
    console.error("[cancel/stripe] error:", err);
    throw new Error("Failed to cancel Stripe subscription.");
  }
}
