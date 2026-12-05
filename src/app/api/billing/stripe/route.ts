// ============================================================
// POST /api/billing/stripe
// Stripe webhook receiver.
//
// Security:
//   1. Stripe-Signature verified via verifyStripeSignature()
//      (timestamp + HMAC-SHA256, 5-minute replay window)
//   2. Uses service-role Supabase client
//   3. Returns 200 on our own errors — Stripe retries on 4xx/5xx,
//      so we absorb and log rather than cascade
//
// Set this URL in Stripe Dashboard → Webhooks:
//   https://<your-domain>/api/billing/stripe
// ============================================================

import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { verifyStripeSignature, handleStripeEvent } from "@/lib/billing/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const rawBody  = await request.text();
  const sigHeader = request.headers.get("stripe-signature");

  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[stripe webhook] STRIPE_WEBHOOK_SECRET is not set");
    return NextResponse.json({ ok: false, reason: "misconfigured" });
  }

  if (!verifyStripeSignature(rawBody, sigHeader, secret)) {
    console.warn("[stripe webhook] signature mismatch — rejected");
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  let event: unknown;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  try {
    const supabase = createServiceClient();
    const result = await handleStripeEvent(
      event as Parameters<typeof handleStripeEvent>[0],
      supabase,
    );
    console.info("[stripe webhook]", result.message);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("[stripe webhook] handler error:", err);
    return NextResponse.json({ ok: false, reason: "internal" });
  }
}
