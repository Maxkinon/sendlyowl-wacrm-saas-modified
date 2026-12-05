// ============================================================
// Variables shared by Automations and Flows — pure, no I/O.
//
// A run carries a scope:
//   contact.*   the contact (name, phone, email, company)
//   event.*     the incoming webhook body, any depth (event.donor.name)
//   order.*     number, total, currency, status, payment_status,
//               items (one line of text), payment_link, …
//   booking.*   service, time, date, status, location, …
//   ticket.*    subject, status, priority, …
//   message.text, vars.*  (existing)
//
// `{{ path }}` is replaced with the value; missing values become "".
// `{{ path | fallback text }}` uses the fallback when the value is
// empty. Objects/arrays render as JSON.
// ============================================================

export interface VariableScope {
  contact?: Record<string, unknown> | null;
  event?: unknown;
  order?: Record<string, unknown> | null;
  booking?: Record<string, unknown> | null;
  ticket?: Record<string, unknown> | null;
  message?: { text?: string };
  vars?: Record<string, unknown>;
}

const TOKEN = /\{\{\s*([\w.-]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g;

/** Read "a.b.0.c" from any JSON value. */
export function readPath(source: unknown, path: string): unknown {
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

export function resolveVariable(scope: VariableScope, path: string): unknown {
  const [ns, ...rest] = path.split('.');
  const root = (scope as Record<string, unknown>)[ns];
  return rest.length ? readPath(root, rest.join('.')) : root;
}

export function stringifyValue(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return '';
  }
}

export function interpolateVariables(text: string, scope: VariableScope): string {
  if (!text || !text.includes('{{')) return text ?? '';
  return text.replace(TOKEN, (_, path: string, fallback?: string) => {
    const value = stringifyValue(resolveVariable(scope, path));
    return value.trim() === '' && fallback !== undefined ? fallback : value;
  });
}

/** Every `{{ path }}` used in a string (for validation / previews). */
export function variablesIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of (text ?? '').matchAll(TOKEN)) out.add(m[1]);
  return [...out];
}

// ── Building record scopes ──────────────────────────────────

function money(amount: unknown, currency: unknown): string {
  const n = Number(amount ?? 0) || 0;
  const cur = typeof currency === 'string' && currency ? currency : 'USD';
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: cur }).format(n);
  } catch {
    return `${cur} ${n.toFixed(2)}`;
  }
}

/** Order row (with items) → friendly variables. */
export function orderScope(order: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!order) return null;
  const items = Array.isArray(order.items) ? (order.items as Record<string, unknown>[]) : [];
  return {
    ...order,
    id: order.id,
    number: order.order_number,
    total: money(order.total, order.currency),
    total_amount: order.total,
    subtotal: money(order.subtotal, order.currency),
    items: items.map((i) => `${i.quantity ?? 1} × ${i.name}`).join(', '),
    item_count: items.reduce((s, i) => s + (Number(i.quantity) || 0), 0),
    payment_link: order.payment_link_url ?? '',
    address: (order.shipping_address as Record<string, unknown> | null)?.text ?? '',
  };
}

export function bookingScope(
  booking: Record<string, unknown> | null | undefined,
  timeZone?: string,
): Record<string, unknown> | null {
  if (!booking) return null;
  const start = booking.starts_at ? new Date(String(booking.starts_at)) : null;
  const fmt = (opts: Intl.DateTimeFormatOptions) => {
    if (!start || Number.isNaN(start.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('en', { ...opts, timeZone }).format(start);
    } catch {
      return new Intl.DateTimeFormat('en', opts).format(start);
    }
  };
  return {
    ...booking,
    service: booking.service_name,
    date: fmt({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    time: fmt({ hour: 'numeric', minute: '2-digit' }),
    when: fmt({ weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }),
    price: booking.price != null ? money(booking.price, booking.currency) : '',
  };
}

/** Variables the builder's "Insert variable" menu offers, by group. */
export const VARIABLE_CATALOG: Record<string, string[]> = {
  contact: ['contact.name', 'contact.phone', 'contact.email', 'contact.company'],
  order: [
    'order.number',
    'order.total',
    'order.status',
    'order.payment_status',
    'order.items',
    'order.payment_link',
    'order.address',
  ],
  booking: ['booking.service', 'booking.date', 'booking.time', 'booking.when', 'booking.status', 'booking.location'],
  ticket: ['ticket.subject', 'ticket.status', 'ticket.priority'],
  message: ['message.text'],
};

// ── Field conditions ────────────────────────────────────────

export const FIELD_OPERATORS = [
  'equals',
  'not_equals',
  'contains',
  'greater_than',
  'less_than',
  'is_set',
  'is_empty',
] as const;
export type FieldOperator = (typeof FIELD_OPERATORS)[number];

export function compareField(actual: unknown, operator: FieldOperator, expected: string): boolean {
  const a = stringifyValue(actual).trim();
  const e = (expected ?? '').trim();
  switch (operator) {
    case 'is_set':
      return a !== '';
    case 'is_empty':
      return a === '';
    case 'equals':
      return a.toLowerCase() === e.toLowerCase();
    case 'not_equals':
      return a.toLowerCase() !== e.toLowerCase();
    case 'contains':
      return e !== '' && a.toLowerCase().includes(e.toLowerCase());
    case 'greater_than':
    case 'less_than': {
      const na = Number(a.replace(/[^0-9.-]/g, ''));
      const ne = Number(e);
      if (!Number.isFinite(na) || !Number.isFinite(ne) || a === '') return false;
      return operator === 'greater_than' ? na > ne : na < ne;
    }
    default:
      return false;
  }
}
