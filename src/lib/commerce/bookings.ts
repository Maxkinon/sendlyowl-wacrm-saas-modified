// ============================================================
// Bookings: validation and persistence shared by /api/bookings, the
// inbox and inbound webhooks.
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CommerceError,
  assertContactInAccount,
  assertConversationInAccount,
  isUuid,
  parseAmount,
  parseCurrency,
  type CreateMeta,
} from './orders';

export const BOOKING_STATUSES = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const BOOKING_SELECT = '*, contact:contacts(id, name, phone)';

/** Longest booking we accept (guards against typo'd end dates). */
const MAX_DURATION_MS = 31 * 24 * 60 * 60 * 1000;

export interface BookingInput {
  contact_id?: string | null;
  conversation_id?: string | null;
  product_id?: string | null;
  service_name?: string;
  staff_id?: string | null;
  starts_at?: string;
  ends_at?: string;
  status?: BookingStatus;
  location?: string | null;
  notes?: string | null;
  price?: number | null;
  currency?: string;
  /** IANA zone the booking was made in, for local times in messages. */
  time_zone?: string | null;
}

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function parseDate(value: unknown, field: string): string {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new CommerceError(`${field} must be an ISO date-time`);
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new CommerceError(`${field} must be an ISO date-time`);
  return d.toISOString();
}

function optionalText(value: unknown, max = 2000): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t ? t.slice(0, max) : null;
}

/**
 * Validate a create/update body. `duration_minutes` may stand in for
 * `ends_at`. With `partial`, absent fields stay absent.
 */
export function parseBookingInput(body: unknown, partial = false): BookingInput {
  if (!body || typeof body !== 'object') throw new CommerceError('Request body must be a JSON object');
  const b = body as Record<string, unknown>;
  const out: BookingInput = {};

  for (const key of ['contact_id', 'conversation_id', 'product_id', 'staff_id'] as const) {
    if (!(key in b)) continue;
    if (b[key] && !isUuid(b[key])) throw new CommerceError(`${key} is not valid`);
    out[key] = (b[key] as string) || null;
  }
  if (b.service_name !== undefined) {
    const s = optionalText(b.service_name, 300);
    if (!s) throw new CommerceError('service_name is required');
    out.service_name = s;
  }
  if (b.starts_at !== undefined) out.starts_at = parseDate(b.starts_at, 'starts_at');
  if (b.ends_at !== undefined) {
    out.ends_at = parseDate(b.ends_at, 'ends_at');
  } else if (b.duration_minutes !== undefined && out.starts_at) {
    const mins = Number(b.duration_minutes);
    if (!Number.isFinite(mins) || mins <= 0) {
      throw new CommerceError('duration_minutes must be more than 0');
    }
    out.ends_at = new Date(new Date(out.starts_at).getTime() + mins * 60_000).toISOString();
  }
  if (b.status !== undefined) {
    if (!(BOOKING_STATUSES as readonly string[]).includes(String(b.status))) {
      throw new CommerceError(`status must be one of: ${BOOKING_STATUSES.join(', ')}`);
    }
    out.status = b.status as BookingStatus;
  }
  if ('location' in b) out.location = optionalText(b.location, 300);
  if ('notes' in b) out.notes = optionalText(b.notes, 5000);
  if ('price' in b) {
    if (b.price === null || b.price === '') out.price = null;
    else {
      const p = parseAmount(b.price);
      if (p === null) throw new CommerceError('price must be a number of 0 or more');
      out.price = p;
    }
  }
  if (b.currency !== undefined) {
    const c = parseCurrency(b.currency);
    if (!c) throw new CommerceError('currency must be a 3-letter code such as USD or BDT');
    out.currency = c;
  }
  if (b.time_zone !== undefined && b.time_zone !== null && b.time_zone !== '') {
    if (!isTimeZone(b.time_zone)) throw new CommerceError('time_zone must be an IANA name such as Asia/Dhaka');
    out.time_zone = b.time_zone;
  }

  if (!partial) {
    if (!out.service_name) throw new CommerceError('service_name is required');
    if (!out.starts_at) throw new CommerceError('starts_at is required');
    if (!out.ends_at) {
      // Default slot: one hour.
      out.ends_at = new Date(new Date(out.starts_at).getTime() + 60 * 60_000).toISOString();
    }
    out.status ??= 'confirmed';
  }
  if (out.starts_at && out.ends_at) checkRange(out.starts_at, out.ends_at);
  return out;
}

export function checkRange(startsAt: string, endsAt: string): void {
  const s = new Date(startsAt).getTime();
  const e = new Date(endsAt).getTime();
  if (e <= s) throw new CommerceError('The booking must end after it starts');
  if (e - s > MAX_DURATION_MS) throw new CommerceError('A booking can be at most 31 days long');
}

export async function assertStaffInAccount(
  db: SupabaseClient,
  accountId: string,
  staffId: string | null | undefined
): Promise<void> {
  if (!staffId) return;
  const { data } = await db
    .from('account_memberships')
    .select('user_id')
    .eq('account_id', accountId)
    .eq('user_id', staffId)
    .maybeSingle();
  if (!data) throw new CommerceError('Staff member is not part of this company', 404);
}

export async function assertProductInAccount(
  db: SupabaseClient,
  accountId: string,
  productId: string | null | undefined
): Promise<void> {
  if (!productId) return;
  const { data } = await db
    .from('products')
    .select('id')
    .eq('id', productId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!data) throw new CommerceError('Product not found', 404);
}

export async function validateBookingRefs(
  db: SupabaseClient,
  accountId: string,
  input: BookingInput
): Promise<void> {
  await assertContactInAccount(db, accountId, input.contact_id);
  await assertConversationInAccount(db, accountId, input.conversation_id);
  await assertStaffInAccount(db, accountId, input.staff_id);
  await assertProductInAccount(db, accountId, input.product_id);
}

export async function loadBooking(db: SupabaseClient, accountId: string, id: string) {
  const { data, error } = await db
    .from('bookings')
    .select(BOOKING_SELECT)
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new CommerceError(error.message, 500);
  return data as Record<string, unknown> | null;
}

export async function createBooking(
  db: SupabaseClient,
  accountId: string,
  input: BookingInput,
  meta: CreateMeta
): Promise<{ booking: Record<string, unknown>; created: boolean }> {
  if (meta.externalId) {
    const { data: existing } = await db
      .from('bookings')
      .select(BOOKING_SELECT)
      .eq('account_id', accountId)
      .eq('source', meta.source)
      .eq('external_id', meta.externalId)
      .maybeSingle();
    if (existing) return { booking: existing as Record<string, unknown>, created: false };
  }

  await validateBookingRefs(db, accountId, input);

  let currency = input.currency;
  if (!currency) {
    const { data: acct } = await db
      .from('accounts')
      .select('default_currency')
      .eq('id', accountId)
      .maybeSingle();
    currency = parseCurrency(acct?.default_currency) ?? 'USD';
  }

  const { data, error } = await db
    .from('bookings')
    .insert({
      account_id: accountId,
      created_by: meta.createdBy,
      contact_id: input.contact_id ?? null,
      conversation_id: input.conversation_id ?? null,
      product_id: input.product_id ?? null,
      service_name: input.service_name,
      staff_id: input.staff_id ?? null,
      starts_at: input.starts_at,
      ends_at: input.ends_at,
      status: input.status ?? 'confirmed',
      location: input.location ?? null,
      notes: input.notes ?? null,
      price: input.price ?? null,
      currency,
      time_zone: input.time_zone ?? null,
      source: meta.source,
      external_id: meta.externalId ?? null,
      metadata: meta.metadata ?? {},
    })
    .select(BOOKING_SELECT)
    .single();
  if (error || !data) throw new CommerceError(error?.message ?? 'Failed to create booking', 500);
  return { booking: data as Record<string, unknown>, created: true };
}
