// ============================================================
// /api/bookings/[id]
//
// GET    — one booking
// PATCH  — reschedule / change status / edit details
// DELETE — remove (admins)
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/account';
import {
  checkRange,
  loadBooking,
  parseBookingInput,
  validateBookingRefs,
} from '@/lib/commerce/bookings';
import { CommerceError, isUuid } from '@/lib/commerce/orders';
import { commerceErrorResponse } from '@/lib/commerce/respond';
import { bookingUpdated } from '@/lib/events/business';

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('viewer');
    const { id } = await params;
    if (!isUuid(id)) throw new CommerceError('Booking not found', 404);
    const booking = await loadBooking(supabase, accountId, id);
    if (!booking) throw new CommerceError('Booking not found', 404);
    return NextResponse.json({ data: booking });
  } catch (err) {
    return commerceErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('agent');
    const { id } = await params;
    if (!isUuid(id)) throw new CommerceError('Booking not found', 404);
    const before = await loadBooking(supabase, accountId, id);
    if (!before) throw new CommerceError('Booking not found', 404);

    const input = parseBookingInput(await request.json().catch(() => null), true);
    if (Object.keys(input).length === 0) throw new CommerceError('Nothing to update');
    // Check the final range against the stored side when only one end moves.
    checkRange(input.starts_at ?? (before.starts_at as string), input.ends_at ?? (before.ends_at as string));
    await validateBookingRefs(supabase, accountId, input);

    const { error } = await supabase
      .from('bookings')
      .update(input)
      .eq('id', id)
      .eq('account_id', accountId);
    if (error) throw new CommerceError(error.message, 500);

    const booking = await loadBooking(supabase, accountId, id);
    if (!booking) throw new CommerceError('Booking not found', 404);
    bookingUpdated(accountId, before, booking);
    return NextResponse.json({ data: booking });
  } catch (err) {
    return commerceErrorResponse(err);
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const { id } = await params;
    if (!isUuid(id)) throw new CommerceError('Booking not found', 404);
    const { error, count } = await supabase
      .from('bookings')
      .delete({ count: 'exact' })
      .eq('id', id)
      .eq('account_id', accountId);
    if (error) throw new CommerceError(error.message, 500);
    if (!count) throw new CommerceError('Booking not found', 404);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return commerceErrorResponse(err);
  }
}
