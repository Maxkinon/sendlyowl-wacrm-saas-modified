// ============================================================
// Inbound webhooks: turn any JSON payload into a Sendly record.
//
// A hook has an `action` and a `mapping` from Sendly field → path in
// the incoming JSON ("customer.phone", "line_items"). A mapping value
// may be a list of paths, joined with a space (first + last name).
// Fields without a mapping are read from the top level under their
// own name, so a sender can also just post Sendly's field names.
//
// Presets cover common senders (Shopify, WooCommerce, forms) so most
// tenants never edit a mapping by hand.
// ============================================================
import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';
import {
  addContactTags,
  findOrCreateContact,
  resolveAuditUserId,
} from '@/lib/api/v1/contacts';
import {
  CommerceError,
  ORDER_STATUSES,
  parseAmount,
  parseCurrency,
  parseOrderInput,
  createOrder,
  type OrderStatus,
  type PaymentStatus,
} from '@/lib/commerce/orders';
import { BOOKING_STATUSES, createBooking, parseBookingInput } from '@/lib/commerce/bookings';
import { engineSendTemplate } from '@/lib/automations/meta-send';
import { interpolateVariables } from '@/lib/automations/variables';
import { ensureConversation } from '@/lib/conversations/ensure';

export const INBOUND_ACTIONS = [
  'event.only',
  'message.send_template',
  'contact.upsert',
  'order.create',
  'booking.create',
  'ticket.create',
] as const;
export type InboundAction = (typeof INBOUND_ACTIONS)[number];

export const INBOUND_TOKEN_PREFIX = 'inh_';

export type MappingValue = string | string[];
export type InboundMapping = Record<string, MappingValue>;

/** Sendly fields each action reads. */
export const ACTION_FIELDS: Record<InboundAction, string[]> = {
  'event.only': ['phone', 'name', 'email', 'tags', 'external_id'],
  'message.send_template': ['phone', 'name', 'email', 'tags', 'external_id'],
  'contact.upsert': ['phone', 'name', 'email', 'company', 'tags'],
  'order.create': [
    'phone',
    'name',
    'email',
    'external_id',
    'currency',
    'items',
    'item_name',
    'item_quantity',
    'item_price',
    'item_sku',
    'total',
    'discount',
    'shipping',
    'tax',
    'status',
    'payment_status',
    'payment_method',
    'notes',
    'tags',
  ],
  'booking.create': [
    'phone',
    'name',
    'email',
    'external_id',
    'service_name',
    'starts_at',
    'ends_at',
    'duration_minutes',
    'location',
    'notes',
    'price',
    'currency',
    'status',
    'tags',
  ],
  'ticket.create': ['phone', 'name', 'email', 'subject', 'description', 'priority', 'category', 'tags'],
};

export interface InboundPreset {
  id: string;
  action: InboundAction;
  mapping: InboundMapping;
}

export const INBOUND_PRESETS: InboundPreset[] = [
  { id: 'notify-template', action: 'message.send_template', mapping: {} },
  { id: 'event-only', action: 'event.only', mapping: {} },
  { id: 'sendly-contact', action: 'contact.upsert', mapping: {} },
  { id: 'sendly-order', action: 'order.create', mapping: {} },
  { id: 'sendly-booking', action: 'booking.create', mapping: {} },
  { id: 'sendly-ticket', action: 'ticket.create', mapping: {} },
  {
    id: 'shopify-order',
    action: 'order.create',
    mapping: {
      phone: ['phone', 'customer.phone', 'shipping_address.phone', 'billing_address.phone'],
      name: ['customer.first_name', 'customer.last_name'],
      email: 'email',
      external_id: 'id',
      currency: 'currency',
      items: 'line_items',
      item_name: 'title',
      item_quantity: 'quantity',
      item_price: 'price',
      item_sku: 'sku',
      discount: 'total_discounts',
      tax: 'total_tax',
      shipping: 'total_shipping_price_set.shop_money.amount',
      payment_status: 'financial_status',
      notes: 'note',
    },
  },
  {
    id: 'woocommerce-order',
    action: 'order.create',
    mapping: {
      phone: ['billing.phone', 'shipping.phone'],
      name: ['billing.first_name', 'billing.last_name'],
      email: 'billing.email',
      external_id: 'id',
      currency: 'currency',
      items: 'line_items',
      item_name: 'name',
      item_quantity: 'quantity',
      item_price: 'price',
      item_sku: 'sku',
      discount: 'discount_total',
      tax: 'total_tax',
      shipping: 'shipping_total',
      status: 'status',
      payment_method: 'payment_method_title',
      notes: 'customer_note',
    },
  },
  {
    id: 'form-lead',
    action: 'contact.upsert',
    mapping: {
      phone: ['phone', 'Phone', 'mobile', 'whatsapp', 'data.phone', 'fields.phone'],
      name: ['name', 'Name', 'full_name', 'data.name', 'fields.name'],
      email: ['email', 'Email', 'data.email', 'fields.email'],
      tags: 'tags',
    },
  },
];

// ── Tokens ──────────────────────────────────────────────────

export function generateInboundToken(): string {
  return `${INBOUND_TOKEN_PREFIX}${randomBytes(24).toString('base64url')}`;
}

export function hashInboundToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// ── Mapping ─────────────────────────────────────────────────

/** Read "a.b.0.c" from a JSON value. */
export function getPath(source: unknown, path: string): unknown {
  if (!path) return undefined;
  let cur: unknown = source;
  for (const part of path.split('.')) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const i = Number(part);
      cur = Number.isInteger(i) ? cur[i] : undefined;
    } else if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function isPresent(v: unknown): boolean {
  return v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '');
}

/**
 * Resolve one field. A list of paths means: for `name`, join every
 * present value with a space; for everything else, take the first
 * present value (fallbacks).
 */
export function resolveField(source: unknown, field: string, mapping: InboundMapping): unknown {
  const m = mapping[field];
  if (m === undefined || m === '' || (Array.isArray(m) && m.length === 0)) {
    return getPath(source, field);
  }
  if (typeof m === 'string') return getPath(source, m);
  const values = m.map((p) => getPath(source, p)).filter(isPresent);
  if (field === 'name') {
    const joined = values.map((v) => String(v).trim()).join(' ').trim();
    return joined || undefined;
  }
  return values[0];
}

export function validateMapping(action: InboundAction, raw: unknown): InboundMapping {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new CommerceError('mapping must be an object');
  const allowed = new Set(ACTION_FIELDS[action]);
  const out: InboundMapping = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.has(key)) throw new CommerceError(`"${key}" is not a field of ${action}`);
    if (typeof value === 'string') {
      if (value.trim()) out[key] = value.trim().slice(0, 200);
    } else if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
      const paths = value.map((v) => v.trim()).filter(Boolean).slice(0, 10);
      if (paths.length) out[key] = paths.map((p) => p.slice(0, 200));
    } else {
      throw new CommerceError(`Mapping for "${key}" must be a path or a list of paths`);
    }
  }
  return out;
}

// ── Value normalisers ───────────────────────────────────────

function text(v: unknown, max = 2000): string | undefined {
  if (!isPresent(v)) return undefined;
  if (typeof v === 'object') return undefined;
  return String(v).trim().slice(0, max);
}

export type PhoneMode = 'plus' | 'digits' | 'country';

/**
 * Phone → "+<digits>" or null.
 *   plus    — must already start with +
 *   digits  — full international number; "+" optional
 *             ("917029622169" → "+917029622169", "00880…" → "+880…")
 *   country — local numbers get `defaultCountry` ("01711…" + 880 →
 *             "+8801711…"); numbers with + or 00 are kept as they are
 */
export function normalizeInboundPhone(
  v: unknown,
  mode: PhoneMode = 'plus',
  defaultCountry?: string | null,
): string | null {
  const raw = text(v, 40);
  if (!raw) return null;
  const compact = raw.replace(/[\s().-]/g, '');
  let s = compact;
  if (mode !== 'plus' && !compact.startsWith('+')) {
    const digits = compact.replace(/^00/, '');
    if (!/^\d+$/.test(digits)) return null;
    if (compact.startsWith('00') || mode === 'digits') {
      s = `+${digits}`;
    } else {
      const cc = (defaultCountry ?? '').replace(/\D/g, '');
      if (!cc) return null;
      s = digits.startsWith(cc) && digits.length > cc.length + 7 ? `+${digits}` : `+${cc}${digits.replace(/^0+/, '')}`;
    }
  }
  const digits = parseInternationalPhone(s);
  // Keep the leading + : findOrCreateContact parses it again.
  return digits ? `+${digits}` : null;
}

export function toTags(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((t) => text(t, 50)).filter(Boolean) as string[];
  const s = text(v, 1000);
  return s ? s.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 20) : [];
}

const ORDER_STATUS_ALIASES: Record<string, OrderStatus> = {
  'on-hold': 'pending',
  'pending-payment': 'pending',
  completed: 'delivered',
  fulfilled: 'delivered',
  failed: 'cancelled',
  cancelled: 'cancelled',
  canceled: 'cancelled',
};

export function toOrderStatus(v: unknown): OrderStatus | undefined {
  const s = text(v, 40)?.toLowerCase();
  if (!s) return undefined;
  if ((ORDER_STATUSES as readonly string[]).includes(s)) return s as OrderStatus;
  return ORDER_STATUS_ALIASES[s] ?? 'pending';
}

export function toPaymentStatus(v: unknown): PaymentStatus | undefined {
  if (v === true) return 'paid';
  const s = text(v, 40)?.toLowerCase();
  if (!s) return undefined;
  if (s === 'paid' || s === 'captured' || s === 'completed' || s === 'success') return 'paid';
  if (s.startsWith('partially_paid') || s === 'partial') return 'partially_paid';
  if (s.includes('refund')) return 'refunded';
  return 'unpaid';
}

// ── Running an action ───────────────────────────────────────

export interface TemplateConfig {
  template_name?: string;
  language?: string;
  /** One entry per {{1}}, {{2}}…; text with {{event.x}} variables. */
  params?: string[];
  /** Tags added to the contact on every request. */
  tags?: string[];
}

export interface InboundHook {
  id: string;
  account_id: string;
  action: InboundAction;
  mapping: InboundMapping;
  phone_mode?: PhoneMode | null;
  default_country?: string | null;
  template_config?: TemplateConfig | null;
}

export interface InboundResult {
  type: 'contact' | 'order' | 'booking' | 'ticket' | 'event' | 'message';
  id: string;
  created: boolean;
  record: Record<string, unknown>;
  contact: { id: string; created: boolean } | null;
}

async function resolveContact(
  db: SupabaseClient,
  hook: InboundHook,
  payload: unknown,
  required: boolean,
  extraTags: string[] = []
): Promise<{ id: string; created: boolean } | null> {
  const accountId = hook.account_id;
  const mapping = hook.mapping ?? {};
  const rawPhone = resolveField(payload, 'phone', mapping);
  const phone = normalizeInboundPhone(rawPhone, hook.phone_mode ?? 'plus', hook.default_country);
  if (!phone) {
    if (required || isPresent(rawPhone)) {
      throw new CommerceError(
        isPresent(rawPhone)
          ? hook.phone_mode === 'country'
            ? 'phone could not be read; check the default country code'
            : 'phone must include the country code, e.g. 917029622169 or +917029622169'
          : 'phone is required',
        422
      );
    }
    return null;
  }
  const auditUserId = await resolveAuditUserId(db, accountId);
  const contact = await findOrCreateContact(db, accountId, auditUserId, {
    phone,
    name: text(resolveField(payload, 'name', mapping), 200) ?? null,
    email: text(resolveField(payload, 'email', mapping), 200) ?? null,
    company: text(resolveField(payload, 'company', mapping), 200) ?? null,
  });
  const tags = [...new Set([...toTags(resolveField(payload, 'tags', mapping)), ...extraTags])];
  if (tags.length) await addContactTags(db, accountId, auditUserId, contact.id, tags);
  return contact;
}

function buildOrderItems(payload: unknown, mapping: InboundMapping) {
  const rawItems = resolveField(payload, 'items', mapping);
  const sub = (item: unknown, field: string, fallback: string) => {
    const m = mapping[field];
    const paths = m === undefined ? [fallback] : Array.isArray(m) ? m : [m];
    for (const p of paths) {
      const v = getPath(item, p);
      if (isPresent(v)) return v;
    }
    return undefined;
  };
  if (!Array.isArray(rawItems)) return [];
  return rawItems.slice(0, 100).map((item) => ({
    name: text(sub(item, 'item_name', 'name'), 300) ?? 'Item',
    quantity: Math.max(1, Math.round(Number(sub(item, 'item_quantity', 'quantity') ?? 1)) || 1),
    unit_price: parseAmount(sub(item, 'item_price', 'price')) ?? 0,
    sku: text(sub(item, 'item_sku', 'sku'), 100) ?? null,
  }));
}

/**
 * Validate and apply one inbound payload. Throws CommerceError (4xx)
 * for payload problems so the route can answer the sender clearly.
 */
export async function runInboundAction(
  db: SupabaseClient,
  hook: InboundHook,
  payload: unknown
): Promise<InboundResult> {
  const accountId = hook.account_id;
  const mapping = hook.mapping ?? {};
  const meta = { inbound_webhook_id: hook.id };

  switch (hook.action) {
    case 'event.only': {
      const contact = await resolveContact(db, hook, payload, false);
      return { type: 'event', id: hook.id, created: false, record: {}, contact };
    }

    case 'message.send_template': {
      const cfg = hook.template_config ?? {};
      if (!cfg.template_name) throw new CommerceError('This webhook has no template selected', 422);
      const contact = await resolveContact(db, hook, payload, true, cfg.tags ?? []);
      const { data: c } = await db
        .from('contacts')
        .select('id, name, phone, email, company')
        .eq('id', contact!.id)
        .single();
      const scope = {
        event: payload,
        contact: c ? { ...c, phone: c.phone ? `+${String(c.phone).replace(/^\+/, '')}` : '' } : null,
      };
      const params = (cfg.params ?? []).map((p) => interpolateVariables(String(p ?? ''), scope));
      const empty = params.findIndex((p) => p.trim() === '');
      if (empty >= 0) {
        throw new CommerceError(`Template value {{${empty + 1}}} is empty for this request`, 422);
      }
      const senderId = await resolveAuditUserId(db, accountId);
      const conversationId = await ensureConversation(db, accountId, senderId, contact!.id);
      let messageId: string;
      try {
        const sent = await engineSendTemplate({
          accountId,
          userId: senderId,
          conversationId,
          contactId: contact!.id,
          templateName: cfg.template_name,
          language: cfg.language,
          params,
        });
        messageId = sent.whatsapp_message_id;
      } catch (err) {
        // WhatsApp refused (template not approved, number not on
        // WhatsApp, account not connected…). The sender can't fix this
        // by retrying, so it is a 422 with WhatsApp's reason.
        throw new CommerceError(
          `WhatsApp did not send the template: ${err instanceof Error ? err.message : String(err)}`,
          422
        );
      }
      return {
        type: 'message',
        id: messageId,
        created: true,
        record: { whatsapp_message_id: messageId, template: cfg.template_name, params, conversation_id: conversationId },
        contact,
      };
    }

    case 'contact.upsert': {
      const contact = await resolveContact(db, hook, payload, true);
      const { data } = await db
        .from('contacts')
        .select('id, name, phone, email, company, created_at')
        .eq('id', contact!.id)
        .single();
      return {
        type: 'contact',
        id: contact!.id,
        created: contact!.created,
        record: data as Record<string, unknown>,
        contact,
      };
    }

    case 'order.create': {
      const contact = await resolveContact(db, hook, payload, false);
      let items = buildOrderItems(payload, mapping);
      const total = parseAmount(resolveField(payload, 'total', mapping));
      if (items.length === 0 && total !== null) {
        items = [{ name: 'Order', quantity: 1, unit_price: total, sku: null }];
      }
      const currency = parseCurrency(resolveField(payload, 'currency', mapping));
      const input = parseOrderInput({
        contact_id: contact?.id ?? null,
        items,
        ...(currency ? { currency } : {}),
        discount: parseAmount(resolveField(payload, 'discount', mapping)) ?? 0,
        shipping: parseAmount(resolveField(payload, 'shipping', mapping)) ?? 0,
        tax: parseAmount(resolveField(payload, 'tax', mapping)) ?? 0,
        status: toOrderStatus(resolveField(payload, 'status', mapping)) ?? 'pending',
        payment_status: toPaymentStatus(resolveField(payload, 'payment_status', mapping)) ?? 'unpaid',
        payment_method: text(resolveField(payload, 'payment_method', mapping), 100) ?? null,
        notes: text(resolveField(payload, 'notes', mapping), 5000) ?? null,
      });
      const externalId = text(resolveField(payload, 'external_id', mapping), 200) ?? null;
      const { order, created } = await createOrder(db, accountId, input, {
        createdBy: null,
        source: 'webhook',
        externalId,
        metadata: meta,
      });
      return { type: 'order', id: order.id as string, created, record: order, contact };
    }

    case 'booking.create': {
      const contact = await resolveContact(db, hook, payload, false);
      const statusRaw = text(resolveField(payload, 'status', mapping), 40)?.toLowerCase();
      const price = parseAmount(resolveField(payload, 'price', mapping));
      const currency = parseCurrency(resolveField(payload, 'currency', mapping));
      const body: Record<string, unknown> = {
        contact_id: contact?.id ?? null,
        service_name: text(resolveField(payload, 'service_name', mapping), 300),
        starts_at: resolveField(payload, 'starts_at', mapping),
        location: text(resolveField(payload, 'location', mapping), 300) ?? null,
        notes: text(resolveField(payload, 'notes', mapping), 5000) ?? null,
        price,
      };
      const endsAt = resolveField(payload, 'ends_at', mapping);
      if (isPresent(endsAt)) body.ends_at = endsAt;
      const duration = resolveField(payload, 'duration_minutes', mapping);
      if (isPresent(duration)) body.duration_minutes = duration;
      if (currency) body.currency = currency;
      if (statusRaw && (BOOKING_STATUSES as readonly string[]).includes(statusRaw)) body.status = statusRaw;
      const input = parseBookingInput(body);
      const externalId = text(resolveField(payload, 'external_id', mapping), 200) ?? null;
      const { booking, created } = await createBooking(db, accountId, input, {
        createdBy: null,
        source: 'webhook',
        externalId,
        metadata: meta,
      });
      return { type: 'booking', id: booking.id as string, created, record: booking, contact };
    }

    case 'ticket.create': {
      const contact = await resolveContact(db, hook, payload, false);
      const subject = text(resolveField(payload, 'subject', mapping), 300);
      if (!subject) throw new CommerceError('subject is required', 422);
      const priority = text(resolveField(payload, 'priority', mapping), 20)?.toLowerCase();
      const category = text(resolveField(payload, 'category', mapping), 40)?.toLowerCase();
      const { data, error } = await db
        .from('tickets')
        .insert({
          account_id: accountId,
          contact_id: contact?.id ?? null,
          subject,
          description: text(resolveField(payload, 'description', mapping), 10000) ?? null,
          priority: ['low', 'medium', 'high', 'urgent'].includes(priority ?? '') ? priority : 'medium',
          category: ['general', 'billing', 'technical', 'order', 'complaint', 'feature_request'].includes(
            category ?? ''
          )
            ? category
            : 'general',
        })
        .select()
        .single();
      if (error || !data) throw new CommerceError(error?.message ?? 'Failed to create ticket', 500);
      return { type: 'ticket', id: data.id as string, created: true, record: data, contact };
    }
  }
}
