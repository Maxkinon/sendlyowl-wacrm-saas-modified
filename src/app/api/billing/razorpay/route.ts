// ============================================================
// POST /api/billing/razorpay
// Razorpay webhook receiver.
//
// Security:
//   1. HMAC-SHA256 signature verified against RAZORPAY_WEBHOOK_SECRET
//   2. Uses service-role Supabase client so RLS is bypassed for writes
//   3. Always returns 200 to prevent Razorpay retries on our errors;
//      errors are logged server-side only
//
// Set this URL in Razorpay Dashboard → Webhooks:
//   https://<your-domain>/api/billing/razorpay
// ============================================================

import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { verifyRazorpaySignature, handleRazorpayEvent } from "@/lib/billing/razorpay";

export const runtime = "nodejs";

// Disable Next.js body parsing — we need the raw bytes for signature verification
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-razorpay-signature");

  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[razorpay webhook] RAZORPAY_WEBHOOK_SECRET is not set");
    // Fail closed — return 200 so Razorpay doesn't retry, but log
    return NextResponse.json({ ok: false, reason: "misconfigured" });
  }

  if (!verifyRazorpaySignature(rawBody, signature, secret)) {
    console.warn("[razorpay webhook] signature mismatch — rejected");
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
    const result = await handleRazorpayEvent(
      event as Parameters<typeof handleRazorpayEvent>[0],
      supabase,
    );
    console.info("[razorpay webhook]", result.message);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("[razorpay webhook] handler error:", err);
    // Always 200 — Razorpay should not retry on our internal errors
    return NextResponse.json({ ok: false, reason: "internal" });
  }
}
