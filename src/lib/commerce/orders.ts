// ============================================================
// Orders: validation and persistence shared by the dashboard API
// (/api/orders), the inbox, and inbound webhooks.
//
// Totals live in the database (migration 078 triggers): callers send
// line items plus discount/shipping/tax, never a total.
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js';

export const ORDER_STATUSES = [
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = ['unpaid', 'partially_paid', 'paid', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const RECORD_SOURCES = ['manual', 'inbox', 'api', 'webhook'] as const;
export type RecordSource = (typeof RECORD_SOURCES)[number];

export const ORDER_SELECT =
  '*, items:order_items(id, product_id, variant_id, name, sku, quantity, unit_price, line_total), contact:contacts(id, name, phone)';

export const MAX_ORDER_ITEMS = 100;

export class CommerceError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'CommerceError';
    this.status = status;
  }
}

export interface OrderItemInput {
  product_id: string | null;
  variant_id: string | null;
  name: string | null;
  sku: string | null;
  quantity: number;
  unit_price: number | null;
}

export interface OrderInput {
  contact_id?: string | null;
  conversation_id?: string | null;
  status?: OrderStatus;
  payment_status?: PaymentStatus;
  payment_method?: string | null;
  currency?: string;
  discount?: number;
  shipping?: number;
  tax?: number;
  notes?: string | null;
  shipping_address?: Record<string, unknown> | null;
  items?: OrderItemInput[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** Parse a non-negative amount; accepts numbers and numeric strings. */
export function parseAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}

function optionalText(value: unknown, max = 2000): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t ? t.slice(0, max) : null;
}

export function parseCurrency(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const c = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : null;
}

function parseItems(raw: unknown): OrderItemInput[] {
  if (!Array.isArray(raw)) throw new CommerceError("'items' must be an array");
  if (raw.length > MAX_ORDER_ITEMS) {
    throw new CommerceError(`An order can have at most ${MAX_ORDER_ITEMS} items`);
  }
  return raw.map((entry, i) => {
    if (!entry || typeof entry !== 'object') {
      throw new CommerceError(`Item ${i + 1} must be an object`);
    }
    const e = entry as Record<string, unknown>;
    const quantity = e.quantity === undefined ? 1 : Number(e.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) {
      throw new CommerceError(`Item ${i + 1}: quantity must be a whole number of at least 1`);
    }
    const unitPrice =
      e.unit_price === undefined && e.price === undefined
        ? null
        : parseAmount(e.unit_price ?? e.price);
    if ((e.unit_price !== undefined || e.price !== undefined) && unitPrice === null) {
      throw new CommerceError(`Item ${i + 1}: price must be a number of 0 or more`);
    }
    const productId = e.product_id ? String(e.product_id) : null;
    if (productId && !isUuid(productId)) {
      throw new CommerceError(`Item ${i + 1}: product_id is not valid`);
    }
    const variantId = e.variant_id ? String(e.variant_id) : null;
    if (variantId && !isUuid(variantId)) {
      throw new CommerceError(`Item ${i + 1}: variant_id is not valid`);
    }
    const name = optionalText(e.name, 300);
    if (!name && !productId) {
      throw new CommerceError(`Item ${i + 1}: give a name or pick a product`);
    }
    return {
      product_id: productId,
      variant_id: variantId,
      name,
      sku: optionalText(e.sku, 100),
      quantity,
      unit_price: unitPrice,
    };
  });
}

/**
 * Validate a create/update body. With `partial`, absent fields stay
 * absent (PATCH); otherwise defaults are filled in (POST).
 */
export function parseOrderInput(body: unknown, partial = false): OrderInput {
  if (!body || typeof body !== 'object') throw new CommerceError('Request body must be a JSON object');
  const b = body as Record<string, unknown>;
  const out: OrderInput = {};

  if ('contact_id' in b) {
    if (b.contact_id && !isUuid(b.contact_id)) throw new CommerceError('contact_id is not valid');
    out.contact_id = (b.contact_id as string) || null;
  }
  if ('conversation_id' in b) {
    if (b.conversation_id && !isUuid(b.conversation_id)) {
      throw new CommerceError('conversation_id is not valid');
    }
    out.conversation_id = (b.conversation_id as string) || null;
  }
  if (b.status !== undefined) {
    if (!(ORDER_STATUSES as readonly string[]).includes(String(b.status))) {
      throw new CommerceError(`status must be one of: ${ORDER_STATUSES.join(', ')}`);
    }
    out.status = b.status as OrderStatus;
  }
  if (b.payment_status !== undefined) {
    if (!(PAYMENT_STATUSES as readonly string[]).includes(String(b.payment_status))) {
      throw new CommerceError(`payment_status must be one of: ${PAYMENT_STATUSES.join(', ')}`);
    }
    out.payment_status = b.payment_status as PaymentStatus;
  }
  if ('payment_method' in b) out.payment_method = optionalText(b.payment_method, 100);
  if (b.currency !== undefined) {
    const c = parseCurrency(b.currency);
    if (!c) throw new CommerceError('currency must be a 3-letter code such as USD or BDT');
    out.currency = c;
  }
  for (const key of ['discount', 'shipping', 'tax'] as const) {
    if (b[key] === undefined) continue;
    const v = parseAmount(b[key]);
    if (v === null) throw new CommerceError(`${key} must be a number of 0 or more`);
    out[key] = v;
  }
  if ('notes' in b) out.notes = optionalText(b.notes, 5000);
  if ('shipping_address' in b) {
    const a = b.shipping_address;
    if (a !== null && (typeof a !== 'object' || Array.isArray(a))) {
      throw new CommerceError('shipping_address must be an object');
    }
    out.shipping_address = (a as Record<string, unknown>) ?? null;
  }
  if (b.items !== undefined) out.items = parseItems(b.items);

  if (!partial) {
    out.items ??= [];
    out.status ??= 'pending';
    out.payment_status ??= 'unpaid';
  }
  return out;
}

export async function assertContactInAccount(
  db: SupabaseClient,
  accountId: string,
  contactId: string | null | undefined
): Promise<void> {
  if (!contactId) return;
  const { data } = await db
    .from('contacts')
    .select('id')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!data) throw new CommerceError('Contact not found', 404);
}

export async function assertConversationInAccount(
  db: SupabaseClient,
  accountId: string,
  conversationId: string | null | undefined
): Promise<void> {
  if (!conversationId) return;
  const { data } = await db
    .from('conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (!data) throw new CommerceError('Conversation not found', 404);
}

interface ProductRow {
  id: string;
  name: string;
  sku: string | null;
  price: number;
}
interface VariantRow {
  id: string;
  product_id: string;
  name: string;
  sku: string | null;
  price: number | null;
}

/**
 * Fill product-linked items from the catalog (name, sku, price) and
 * check every product/variant belongs to this company.
 */
export async function resolveItems(
  db: SupabaseClient,
  accountId: string,
  items: OrderItemInput[]
) {
  const productIds = [...new Set(items.map((i) => i.product_id).filter(Boolean))] as string[];
  const variantIds = [...new Set(items.map((i) => i.variant_id).filter(Boolean))] as string[];

  const products = new Map<string, ProductRow>();
  if (productIds.length) {
    const { data } = await db
      .from('products')
      .select('id, name, sku, price')
      .eq('account_id', accountId)
      .in('id', productIds);
    for (const p of (data ?? []) as ProductRow[]) products.set(p.id, p);
  }
  const variants = new Map<string, VariantRow>();
  if (variantIds.length) {
    const { data } = await db
      .from('product_variants')
      .select('id, product_id, name, sku, price')
      .eq('account_id', accountId)
      .in('id', variantIds);
    for (const v of (data ?? []) as VariantRow[]) variants.set(v.id, v);
  }

  return items.map((item, i) => {
    const product = item.product_id ? products.get(item.product_id) : undefined;
    if (item.product_id && !product) throw new CommerceError(`Item ${i + 1}: product not found`, 404);
    const variant = item.variant_id ? variants.get(item.variant_id) : undefined;
    if (item.variant_id && (!variant || (product && variant.product_id !== product.id))) {
      throw new CommerceError(`Item ${i + 1}: variant not found`, 404);
    }
    const name =
      item.name ?? (product ? (variant ? `${product.name} · ${variant.name}` : product.name) : '');
    return {
      account_id: accountId,
      product_id: item.product_id,
      variant_id: item.variant_id,
      name,
      sku: item.sku ?? variant?.sku ?? product?.sku ?? null,
      quantity: item.quantity,
      unit_price: item.unit_price ?? Number(variant?.price ?? product?.price ?? 0),
    };
  });
}

export async function loadOrder(db: SupabaseClient, accountId: string, id: string) {
  const { data, error } = await db
    .from('orders')
    .select(ORDER_SELECT)
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new CommerceError(error.message, 500);
  return data as Record<string, unknown> | null;
}

export async function replaceOrderItems(
  db: SupabaseClient,
  accountId: string,
  orderId: string,
  items: OrderItemInput[]
): Promise<void> {
  const rows = await resolveItems(db, accountId, items);
  const { error: delError } = await db
    .from('order_items')
    .delete()
    .eq('order_id', orderId)
    .eq('account_id', accountId);
  if (delError) throw new CommerceError(delError.message, 500);
  if (rows.length === 0) return;
  const { error } = await db
    .from('order_items')
    .insert(rows.map((r) => ({ ...r, order_id: orderId })));
  if (error) throw new CommerceError(error.message, 500);
}

export interface CreateMeta {
  createdBy: string | null;
  source: RecordSource;
  externalId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Create an order with its items. With an `externalId`, a repeat call
 * for the same source returns the existing order (`created: false`).
 */
export async function createOrder(
  db: SupabaseClient,
  accountId: string,
  input: OrderInput,
  meta: CreateMeta
): Promise<{ order: Record<string, unknown>; created: boolean }> {
  if (meta.externalId) {
    const { data: existing } = await db
      .from('orders')
      .select('id')
      .eq('account_id', accountId)
      .eq('source', meta.source)
      .eq('external_id', meta.externalId)
      .maybeSingle();
    if (existing) {
      const order = await loadOrder(db, accountId, existing.id as string);
      if (order) return { order, created: false };
    }
  }

  await assertContactInAccount(db, accountId, input.contact_id);
  await assertConversationInAccount(db, accountId, input.conversation_id);
  const items = await resolveItems(db, accountId, input.items ?? []);

  let currency = input.currency;
  if (!currency) {
    const { data: acct } = await db
      .from('accounts')
      .select('default_currency')
      .eq('id', accountId)
      .maybeSingle();
    currency = parseCurrency(acct?.default_currency) ?? 'USD';
  }

  const { data: order, error } = await db
    .from('orders')
    .insert({
      account_id: accountId,
      created_by: meta.createdBy,
      contact_id: input.contact_id ?? null,
      conversation_id: input.conversation_id ?? null,
      status: input.status ?? 'pending',
      payment_status: input.payment_status ?? 'unpaid',
      payment_method: input.payment_method ?? null,
      currency,
      discount: input.discount ?? 0,
      shipping: input.shipping ?? 0,
      tax: input.tax ?? 0,
      notes: input.notes ?? null,
      shipping_address: input.shipping_address ?? null,
      source: meta.source,
      external_id: meta.externalId ?? null,
      metadata: meta.metadata ?? {},
    })
    .select('id')
    .single();
  if (error || !order) throw new CommerceError(error?.message ?? 'Failed to create order', 500);

  if (items.length) {
    const { error: itemsError } = await db
      .from('order_items')
      .insert(items.map((r) => ({ ...r, order_id: order.id })));
    if (itemsError) {
      // Don't leave an empty order behind.
      await db.from('orders').delete().eq('id', order.id);
      throw new CommerceError(itemsError.message, 500);
    }
  }

  const full = await loadOrder(db, accountId, order.id as string);
  if (!full) throw new CommerceError('Order not found after create', 500);
  return { order: full, created: true };
}
