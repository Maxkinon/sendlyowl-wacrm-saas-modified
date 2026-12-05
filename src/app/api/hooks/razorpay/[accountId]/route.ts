// ============================================================
// POST /api/hooks/razorpay/[accountId] — a company's own Razorpay
// webhook. Verifies X-Razorpay-Signature with the company's webhook
// secret, then marks the linked order paid on `payment_link.paid`.
//
// Always 200 for events we don't act on, so Razorpay doesn't retry.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { verifyRazorpaySignature } from '@/lib/billing/razorpay';
import { isUuid, loadOrder } from '@/lib/commerce/orders';
import { loadRazorpay } from '@/lib/integrations/razorpay';
import { createServiceClient } from '@/lib/supabase/service';
import { orderUpdated } from '@/lib/events/business';

type Params = { params: Promise<{ accountId: string }> };

interface PaymentLinkEvent {
  event?: string;
  payload?: {
    payment_link?: {
      entity?: {
        id?: string;
        status?: string;
        amount?: number;
        amount_paid?: number;
        notes?: Record<string, string> | null;
      };
    };
  };
}

export async function POST(request: NextRequest, { params }: Params) {
  const { accountId } = await params;
  if (!isUuid(accountId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const raw = await request.text();
  const db = createServiceClient();
  const creds = await loadRazorpay(db, accountId);
  if (!creds?.webhookSecret) {
    return NextResponse.json({ error: 'Razorpay webhook is not set up' }, { status: 404 });
  }
  if (!verifyRazorpaySignature(raw, request.headers.get('x-razorpay-signature'), creds.webhookSecret)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let event: PaymentLinkEvent;
  try {
    event = JSON.parse(raw) as PaymentLinkEvent;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (event.event !== 'payment_link.paid' && event.event !== 'payment_link.partially_paid') {
    return NextResponse.json({ ok: true, ignored: event.event ?? null });
  }

  const entity = event.payload?.payment_link?.entity;
  const orderId = entity?.notes?.sendly_order_id;
  if (!orderId || !isUuid(orderId) || entity?.notes?.sendly_account_id !== accountId) {
    return NextResponse.json({ ok: true, ignored: 'not a Sendly order link' });
  }

  const before = await loadOrder(db, accountId, orderId);
  if (!before) return NextResponse.json({ ok: true, ignored: 'order not found' });

  const paymentStatus = event.event === 'payment_link.paid' ? 'paid' : 'partially_paid';
  if (before.payment_status === paymentStatus) return NextResponse.json({ ok: true, unchanged: true });

  const metadata = {
    ...((before.metadata as Record<string, unknown>) ?? {}),
    razorpay_payment_link_id: entity?.id ?? null,
    razorpay_amount_paid: entity?.amount_paid ?? null,
  };
  const { error } = await db
    .from('orders')
    .update({
      payment_status: paymentStatus,
      payment_method: 'Razorpay',
      metadata,
      ...(before.status === 'pending' && paymentStatus === 'paid' ? { status: 'confirmed' } : {}),
    })
    .eq('id', orderId)
    .eq('account_id', accountId);
  if (error) {
    console.error('[hooks/razorpay] update failed:', error);
    return NextResponse.json({ error: 'Update failed' }, { status: 500 });
  }

  const order = await loadOrder(db, accountId, orderId);
  if (order) {
    orderUpdated(accountId, before, order);
  }
  return NextResponse.json({ ok: true });
}
