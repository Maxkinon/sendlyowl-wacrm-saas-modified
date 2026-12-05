// ============================================================
// POST /api/orders/[id]/payment-link — create a Razorpay payment
// link for the order's total with the company's own Razorpay keys.
// Stores the link on the order so it can be sent from the inbox.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/account';
import { CommerceError, isUuid, loadOrder } from '@/lib/commerce/orders';
import { commerceErrorResponse } from '@/lib/commerce/respond';
import { RazorpayError, createPaymentLink, loadRazorpay } from '@/lib/integrations/razorpay';
import { createServiceClient } from '@/lib/supabase/service';
import { orderUpdated } from '@/lib/events/business';

type Params = { params: Promise<{ id: string }> };

export async function POST(_request: NextRequest, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('agent');
    const { id } = await params;
    if (!isUuid(id)) throw new CommerceError('Order not found', 404);
    const order = await loadOrder(supabase, accountId, id);
    if (!order) throw new CommerceError('Order not found', 404);
    if (order.payment_status === 'paid') throw new CommerceError('This order is already paid');
    if (order.status === 'cancelled' || order.status === 'refunded') {
      throw new CommerceError('This order is cancelled');
    }

    const creds = await loadRazorpay(createServiceClient(), accountId);
    if (!creds) {
      throw new CommerceError('Connect Razorpay in Integrations to create payment links');
    }

    const contact = order.contact as { name?: string | null; phone?: string | null } | null;
    const link = await createPaymentLink(creds, {
      orderId: id,
      accountId,
      orderNumber: String(order.order_number ?? ''),
      amount: Number(order.total),
      currency: String(order.currency),
      customerName: contact?.name ?? null,
      customerPhone: contact?.phone ?? null,
    });

    const metadata = { ...((order.metadata as Record<string, unknown>) ?? {}), razorpay_payment_link_id: link.id };
    const { error } = await supabase
      .from('orders')
      .update({ payment_link_url: link.url, payment_method: 'Razorpay', metadata })
      .eq('id', id)
      .eq('account_id', accountId);
    if (error) throw new CommerceError(error.message, 500);

    const updated = await loadOrder(supabase, accountId, id);
    if (updated) orderUpdated(accountId, order, updated);
    return NextResponse.json({ data: { url: link.url, order: updated } });
  } catch (err) {
    if (err instanceof RazorpayError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return commerceErrorResponse(err);
  }
}
