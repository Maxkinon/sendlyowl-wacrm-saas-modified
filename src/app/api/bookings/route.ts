// ============================================================
// /api/bookings
//
// GET  — list bookings (filter: from, to, status, contact_id,
//        staff_id; ordered by start time)
// POST — create a booking
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/account';
import {
  BOOKING_SELECT,
  BOOKING_STATUSES,
  createBooking,
  parseBookingInput,
} from '@/lib/commerce/bookings';
import { isUuid } from '@/lib/commerce/orders';
import { commerceErrorResponse } from '@/lib/commerce/respond';
import { createServiceClient } from '@/lib/supabase/service';
import { bookingCreated } from '@/lib/events/business';

const LIMIT_MAX = 500;

function isoOrNull(value: string | null): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('viewer');
    const sp = request.nextUrl.searchParams;
    const from = isoOrNull(sp.get('from'));
    const to = isoOrNull(sp.get('to'));
    const status = sp.get('status') ?? '';
    const contactId = sp.get('contact_id') ?? '';
    const staffId = sp.get('staff_id') ?? '';
    const limit = Math.min(LIMIT_MAX, Math.max(1, Number(sp.get('limit') ?? 200) || 200));
    const descending = sp.get('order') === 'desc';

    let query = supabase
      .from('bookings')
      .select(BOOKING_SELECT, { count: 'exact' })
      .eq('account_id', accountId)
      .order('starts_at', { ascending: !descending })
      .limit(limit);

    // Overlap with [from, to): starts before `to` and ends after `from`.
    if (from) query = query.gt('ends_at', from);
    if (to) query = query.lt('starts_at', to);
    if (status && (BOOKING_STATUSES as readonly string[]).includes(status)) query = query.eq('status', status);
    if (contactId && isUuid(contactId)) query = query.eq('contact_id', contactId);
    if (staffId && isUuid(staffId)) query = query.eq('staff_id', staffId);

    const { data, count, error } = await query;
    if (error) {
      console.error('[api/bookings] list error:', error);
      return NextResponse.json({ error: 'Failed to load bookings' }, { status: 500 });
    }
    return NextResponse.json({ data, count });
  } catch (err) {
    return commerceErrorResponse(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const body = await request.json().catch(() => null);
    const input = parseBookingInput(body);
    const source = (body as Record<string, unknown>)?.source === 'inbox' ? 'inbox' : 'manual';
    const { booking } = await createBooking(supabase, accountId, input, { createdBy: userId, source });
    // First dashboard booking teaches the company its time zone.
    if (input.time_zone) {
      await createServiceClient()
        .from('accounts')
        .update({ timezone: input.time_zone })
        .eq('id', accountId)
        .is('timezone', null);
    }
    bookingCreated(accountId, booking);
    return NextResponse.json({ data: booking }, { status: 201 });
  } catch (err) {
    return commerceErrorResponse(err);
  }
}
