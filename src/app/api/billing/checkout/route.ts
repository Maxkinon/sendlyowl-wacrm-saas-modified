// ============================================================
// POST /api/billing/checkout
//
// Creates a checkout session for Razorpay or Stripe depending
// on the requested currency / gateway.
//
// Body: {
//   plan_id:  string    // 'starter' | 'growth' | 'business' | 'enterprise'
//   gateway:  'razorpay' | 'stripe'
//   currency: 'INR' | 'USD'   (optional, inferred from gateway)
// }
//
// Success: {
//   gateway: 'razorpay'
//   order_id: string        // Razorpay order ID
//   key_id: string          // public Razorpay key
//   amount: number          // minor units
//   currency: string
//   prefill: { name, email }
//   subscription_id?: string // if Razorpay subscription flow
// }
//   OR
// {
//   gateway: 'stripe'
//   session_url: string     // redirect to Stripe Checkout
// }
// ============================================================

import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { createServiceClient } from "@/lib/supabase/service";
import type { Plan } from "@/types";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export async function POST(request: Request) {
  try {
    // Billing changes require at least admin
    const ctx = await requireRole("admin");

    const body = await request.json().catch(() => null) as {
      plan_id?: string;
      gateway?: string;
    } | null;

    const planId  = body?.plan_id;
    const gateway = body?.gateway;

    if (!planId || typeof planId !== "string") {
      return NextResponse.json({ error: "plan_id is required." }, { status: 400 });
    }
    if (gateway !== "razorpay" && gateway !== "stripe") {
      return NextResponse.json({ error: "gateway must be razorpay or stripe." }, { status: 400 });
    }

    // Load the plan
    const svc = createServiceClient();
    const { data: plan, error: planErr } = await svc
      .from("plans")
      .select("*")
      .eq("id", planId)
      .eq("is_active", true)
      .maybeSingle();

    if (planErr || !plan) {
      return NextResponse.json({ error: "Plan not found." }, { status: 404 });
    }

    // Resolve org id via caller's account
    const { data: acc } = await ctx.supabase
      .from("accounts")
      .select("organization_id")
      .eq("id", ctx.accountId)
      .maybeSingle();

    const orgId = acc?.organization_id;
    if (!orgId) {
      return NextResponse.json({ error: "Organization not found." }, { status: 400 });
    }

    // Load profile for prefill
    const { data: profile } = await ctx.supabase
      .from("profiles")
      .select("full_name, email")
      .eq("user_id", ctx.userId)
      .maybeSingle();

    if (gateway === "razorpay") {
      return handleRazorpayCheckout(plan as Plan, orgId, profile, ctx.userId);
    }
    return handleStripeCheckout(plan as Plan, orgId, profile, ctx.userId);

  } catch (err) {
    return toErrorResponse(err);
  }
}

// ── Razorpay ─────────────────────────────────────────────

async function handleRazorpayCheckout(
  plan: Plan,
  orgId: string,
  profile: { full_name: string | null; email: string } | null,
  userId: string,
) {
  const keyId     = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    console.error("[checkout/razorpay] RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not set");
    return NextResponse.json({ error: "Payment gateway not configured." }, { status: 503 });
  }

  if (plan.price_inr <= 0) {
    return NextResponse.json({ error: "This plan has no INR price." }, { status: 400 });
  }

  // Create a Razorpay subscription via their REST API
  // Razorpay Plan ID must be pre-created in the dashboard and stored
  // in env vars: RAZORPAY_PLAN_ID_STARTER, RAZORPAY_PLAN_ID_GROWTH, etc.
  const razorpayPlanId = process.env[`RAZORPAY_PLAN_ID_${plan.id.toUpperCase()}`];
  if (!razorpayPlanId) {
    return NextResponse.json(
      { error: `Razorpay plan ID for ${plan.id} is not configured. Set RAZORPAY_PLAN_ID_${plan.id.toUpperCase()}.` },
      { status: 503 },
    );
  }

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

  const rzRes = await fetch("https://api.razorpay.com/v1/subscriptions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${auth}`,
    },
    body: JSON.stringify({
      plan_id:         razorpayPlanId,
      total_count:     120, // 10 years max; Razorpay requires a count
      quantity:        1,
      customer_notify: 1,
      notes:           { sendly_org_id: orgId, sendly_user_id: userId },
    }),
  });

  if (!rzRes.ok) {
    const err = await rzRes.text();
    console.error("[checkout/razorpay] subscription create error:", err);
    return NextResponse.json({ error: "Failed to create Razorpay subscription." }, { status: 502 });
  }

  const rzData = await rzRes.json() as { id: string; short_url?: string };

  // Store the pending subscription in our DB so the webhook can find it
  const svc = createServiceClient();
  await svc.from("subscriptions").upsert({
    organization_id:         orgId,
    plan_id:                 plan.id,
    gateway:                 "razorpay",
    gateway_subscription_id: rzData.id,
    status:                  "trialing",
    currency:                "INR",
  }, { onConflict: "organization_id" });

  return NextResponse.json({
    gateway:         "razorpay",
    subscription_id: rzData.id,
    key_id:          keyId,
    amount:          plan.price_inr,
    currency:        "INR",
    plan_name:       plan.name,
    prefill: {
      name:  profile?.full_name ?? "",
      email: profile?.email     ?? "",
    },
  });
}

// ── Stripe ───────────────────────────────────────────────

async function handleStripeCheckout(
  plan: Plan,
  orgId: string,
  profile: { full_name: string | null; email: string } | null,
  _userId: string,
) {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    console.error("[checkout/stripe] STRIPE_SECRET_KEY not set");
    return NextResponse.json({ error: "Payment gateway not configured." }, { status: 503 });
  }

  if (plan.price_usd <= 0) {
    return NextResponse.json({ error: "This plan has no USD price." }, { status: 400 });
  }

  const stripePriceId = process.env[`STRIPE_PRICE_ID_${plan.id.toUpperCase()}`];
  if (!stripePriceId) {
    return NextResponse.json(
      { error: `Stripe price ID for ${plan.id} is not configured. Set STRIPE_PRICE_ID_${plan.id.toUpperCase()}.` },
      { status: 503 },
    );
  }

  // Create Stripe Checkout Session via REST API (no SDK needed)
  const params = new URLSearchParams({
    "mode":                        "subscription",
    "line_items[0][price]":        stripePriceId,
    "line_items[0][quantity]":     "1",
    "success_url":                 `${SITE_URL}/settings?tab=billing&checkout=success`,
    "cancel_url":                  `${SITE_URL}/settings?tab=billing&checkout=cancelled`,
    "subscription_data[metadata][sendly_org_id]": orgId,
    "allow_promotion_codes":       "true",
  });

  if (profile?.email) {
    params.append("customer_email", profile.email);
  }

  if (plan.trial_days > 0) {
    params.append("subscription_data[trial_period_days]", String(plan.trial_days));
  }

  const stripeRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Bearer ${secretKey}`,
    },
    body: params.toString(),
  });

  if (!stripeRes.ok) {
    const err = await stripeRes.text();
    console.error("[checkout/stripe] session create error:", err);
    return NextResponse.json({ error: "Failed to create Stripe checkout session." }, { status: 502 });
  }

  const session = await stripeRes.json() as { url: string; id: string };

  return NextResponse.json({
    gateway:     "stripe",
    session_url: session.url,
    session_id:  session.id,
  });
}
