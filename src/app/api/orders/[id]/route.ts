// ============================================================
// /api/orders/[id]
//
// GET    — order with items and contact
// PATCH  — update status, payment, charges, notes, address, contact;
//          `items` (when present) replaces all line items
// DELETE — remove (admins)
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/account';
import {
  CommerceError,
  assertContactInAccount,
  assertConversationInAccount,
  isUuid,
  loadOrder,
  parseOrderInput,
  replaceOrderItems,
} from '@/lib/commerce/orders';
import { commerceErrorResponse } from '@/lib/commerce/respond';
import { orderUpdated } from '@/lib/events/business';

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('viewer');
    const { id } = await params;
    if (!isUuid(id)) throw new CommerceError('Order not found', 404);
    const order = await loadOrder(supabase, accountId, id);
    if (!order) throw new CommerceError('Order not found', 404);
    return NextResponse.json({ data: order });
  } catch (err) {
    return commerceErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('agent');
    const { id } = await params;
    if (!isUuid(id)) throw new CommerceError('Order not found', 404);
    const before = await loadOrder(supabase, accountId, id);
    if (!before) throw new CommerceError('Order not found', 404);

    const input = parseOrderInput(await request.json().catch(() => null), true);
    await assertContactInAccount(supabase, accountId, input.contact_id);
    await assertConversationInAccount(supabase, accountId, input.conversation_id);

    const { items, ...fields } = input;
    if (Object.keys(fields).length === 0 && items === undefined) {
      throw new CommerceError('Nothing to update');
    }
    if (items !== undefined) await replaceOrderItems(supabase, accountId, id, items);
    if (Object.keys(fields).length) {
      const { error } = await supabase
        .from('orders')
        .update(fields)
        .eq('id', id)
        .eq('account_id', accountId);
      if (error) throw new CommerceError(error.message, 500);
    }

    const order = await loadOrder(supabase, accountId, id);
    if (!order) throw new CommerceError('Order not found', 404);
    orderUpdated(accountId, before, order);
    return NextResponse.json({ data: order });
  } catch (err) {
    return commerceErrorResponse(err);
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const { id } = await params;
    if (!isUuid(id)) throw new CommerceError('Order not found', 404);
    const { error, count } = await supabase
      .from('orders')
      .delete({ count: 'exact' })
      .eq('id', id)
      .eq('account_id', accountId);
    if (error) throw new CommerceError(error.message, 500);
    if (!count) throw new CommerceError('Order not found', 404);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return commerceErrorResponse(err);
  }
}
