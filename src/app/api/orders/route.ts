// ============================================================
// /api/orders
//
// GET  — list orders (filter: status, payment_status, contact_id,
//        q = order number / contact name / phone; paginated)
// POST — create an order with line items
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/account';
import {
  ORDER_SELECT,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  createOrder,
  isUuid,
  parseOrderInput,
} from '@/lib/commerce/orders';
import { commerceErrorResponse } from '@/lib/commerce/respond';
import { orderCreated } from '@/lib/events/business';

const PAGE_SIZE_MAX = 100;

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('viewer');
    const sp = request.nextUrl.searchParams;
    const page = Math.max(0, Number(sp.get('page') ?? 0) || 0);
    const limit = Math.min(PAGE_SIZE_MAX, Math.max(1, Number(sp.get('limit') ?? 25) || 25));
    const status = sp.get('status') ?? '';
    const payment = sp.get('payment_status') ?? '';
    const contactId = sp.get('contact_id') ?? '';
    const q = (sp.get('q') ?? '').trim().replace(/[%,()]/g, '');

    let query = supabase
      .from('orders')
      .select(ORDER_SELECT, { count: 'exact' })
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .range(page * limit, page * limit + limit - 1);

    if (status && (ORDER_STATUSES as readonly string[]).includes(status)) query = query.eq('status', status);
    if (payment && (PAYMENT_STATUSES as readonly string[]).includes(payment)) {
      query = query.eq('payment_status', payment);
    }
    if (contactId && isUuid(contactId)) query = query.eq('contact_id', contactId);

    if (q) {
      // Match the order number directly, or contacts by name/phone.
      const { data: contacts } = await supabase
        .from('contacts')
        .select('id')
        .eq('account_id', accountId)
        .or(`name.ilike.%${q}%,phone.ilike.%${q}%`)
        .limit(200);
      const ids = (contacts ?? []).map((c: { id: string }) => c.id);
      const filters = [`order_number.ilike.%${q}%`];
      if (ids.length) filters.push(`contact_id.in.(${ids.join(',')})`);
      query = query.or(filters.join(','));
    }

    const { data, count, error } = await query;
    if (error) {
      console.error('[api/orders] list error:', error);
      return NextResponse.json({ error: 'Failed to load orders' }, { status: 500 });
    }
    return NextResponse.json({ data, count, page, limit });
  } catch (err) {
    return commerceErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const body = await request.json().catch(() => null);
    const input = parseOrderInput(body);
    const source = (body as Record<string, unknown>)?.source === 'inbox' ? 'inbox' : 'manual';
    const { order } = await createOrder(supabase, accountId, input, { createdBy: userId, source });
    orderCreated(accountId, order);
    return NextResponse.json({ data: order }, { status: 201 });
  } catch (err) {
    return commerceErrorResponse(err);
  }
}
