'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Search, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { contactSearchFilter } from '@/lib/contacts/search-filter';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

// ── Types shared by the Orders and Bookings UIs ─────────────

export interface ContactRef {
  id: string;
  name: string | null;
  phone: string | null;
}

export interface OrderItemRow {
  id?: string;
  product_id: string | null;
  variant_id?: string | null;
  name: string;
  sku: string | null;
  quantity: number;
  unit_price: number;
  line_total?: number;
}

export interface OrderRow {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  payment_method: string | null;
  payment_link_url: string | null;
  currency: string;
  subtotal: number;
  discount: number;
  shipping: number;
  tax: number;
  total: number;
  notes: string | null;
  shipping_address: Record<string, string> | null;
  source: string;
  conversation_id: string | null;
  created_at: string;
  updated_at: string;
  contact: ContactRef | null;
  items: OrderItemRow[];
}

export interface BookingRow {
  id: string;
  service_name: string;
  starts_at: string;
  ends_at: string;
  status: string;
  location: string | null;
  notes: string | null;
  price: number | null;
  currency: string;
  staff_id: string | null;
  product_id: string | null;
  source: string;
  conversation_id: string | null;
  contact: ContactRef | null;
  created_at: string;
}

export const ORDER_STATUSES = [
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;
export const PAYMENT_STATUSES = ['unpaid', 'partially_paid', 'paid', 'refunded'] as const;
export const BOOKING_STATUSES = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'] as const;
export const CURRENCY_CHOICES = ['USD', 'INR', 'BDT', 'EUR', 'GBP', 'AED', 'SAR', 'PKR', 'IDR', 'BRL', 'KRW'];

/** Money with the currency's own decimals ("৳4,500.00", "$12.50"). */
export function formatMoney(amount: number | string | null | undefined, currency: string): string {
  const n = Number(amount ?? 0) || 0;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

export function contactLabel(c: ContactRef | null | undefined, fallback: string): string {
  if (!c) return fallback;
  return c.name?.trim() || (c.phone ? `+${c.phone.replace(/^\+/, '')}` : fallback);
}

// ── Status chips ────────────────────────────────────────────

const TONE = {
  neutral: 'bg-muted text-muted-foreground',
  info: 'bg-primary/12 text-primary',
  good: 'bg-status-good/12 text-status-good',
  warn: 'bg-status-warning/14 text-status-warning',
  bad: 'bg-status-critical/12 text-status-critical',
} as const;

const ORDER_TONE: Record<string, keyof typeof TONE> = {
  pending: 'warn',
  confirmed: 'info',
  processing: 'info',
  shipped: 'info',
  delivered: 'good',
  cancelled: 'neutral',
  refunded: 'bad',
};
const PAYMENT_TONE: Record<string, keyof typeof TONE> = {
  unpaid: 'warn',
  partially_paid: 'info',
  paid: 'good',
  refunded: 'neutral',
};
const BOOKING_TONE: Record<string, keyof typeof TONE> = {
  pending: 'warn',
  confirmed: 'info',
  completed: 'good',
  cancelled: 'neutral',
  no_show: 'bad',
};

export function StatusChip({
  kind,
  value,
  className,
}: {
  kind: 'order' | 'payment' | 'booking';
  value: string;
  className?: string;
}) {
  const t = useTranslations('Commerce');
  const map = kind === 'order' ? ORDER_TONE : kind === 'payment' ? PAYMENT_TONE : BOOKING_TONE;
  const ns = kind === 'order' ? 'orderStatus' : kind === 'payment' ? 'paymentStatus' : 'bookingStatus';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap',
        TONE[map[value] ?? 'neutral'],
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-current opacity-70" aria-hidden />
      {t(`${ns}.${value}`)}
    </span>
  );
}

// ── Contact search ──────────────────────────────────────────

/**
 * Inline contact search (no popover, so it works inside dialogs).
 * Shows the chosen contact as a chip with a clear button.
 */
export function ContactSearchSelect({
  value,
  onChange,
  disabled,
}: {
  value: ContactRef | null;
  onChange: (contact: ContactRef | null) => void;
  disabled?: boolean;
}) {
  const t = useTranslations('Commerce.form');
  const { accountId } = useAuth();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ContactRef[]>([]);
  const [open, setOpen] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!open || !accountId) return;
    const run = ++seq.current;
    const timer = window.setTimeout(async () => {
      let q = createClient()
        .from('contacts')
        .select('id, name, phone')
        .eq('account_id', accountId)
        .order('updated_at', { ascending: false })
        .limit(8);
      const filter = contactSearchFilter(query);
      if (filter) q = q.or(filter);
      const { data } = await q;
      if (run === seq.current) setResults((data ?? []) as ContactRef[]);
    }, query ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [query, open, accountId]);

  if (value) {
    return (
      <div className="flex h-9 items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 text-sm">
        <span className="min-w-0 truncate">
          <span className="font-medium text-foreground">{contactLabel(value, t('noContact'))}</span>
          {value.phone && value.name ? (
            <span className="num ml-2 text-xs text-muted-foreground">+{value.phone.replace(/^\+/, '')}</span>
          ) : null}
        </span>
        {!disabled ? (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
            aria-label={t('clearContact')}
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={query}
        disabled={disabled}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        placeholder={t('searchContact')}
        className="pl-8"
      />
      {open ? (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-auto rounded-lg border border-border bg-popover p-1 shadow-tile-hover">
          {results.length === 0 ? (
            <li className="px-2 py-2 text-xs text-muted-foreground">{t('noContactsFound')}</li>
          ) : (
            results.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onChange(c);
                    setQuery('');
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
                >
                  <span className="truncate">{c.name || t('unnamed')}</span>
                  {c.phone ? (
                    <span className="num shrink-0 text-xs text-muted-foreground">+{c.phone.replace(/^\+/, '')}</span>
                  ) : null}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

// ── Product search (for order lines) ────────────────────────

export interface ProductRef {
  id: string;
  name: string;
  sku: string | null;
  price: number;
  currency: string;
}

export function ProductSearch({ onPick }: { onPick: (p: ProductRef) => void }) {
  const t = useTranslations('Commerce.form');
  const { accountId } = useAuth();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ProductRef[]>([]);
  const [open, setOpen] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!open || !accountId) return;
    const run = ++seq.current;
    const timer = window.setTimeout(async () => {
      let q = createClient()
        .from('products')
        .select('id, name, sku, price, currency')
        .eq('account_id', accountId)
        .eq('is_active', true)
        .order('times_sent', { ascending: false })
        .limit(8);
      const clean = query.trim().replace(/[%,()]/g, '');
      if (clean) q = q.or(`name.ilike.%${clean}%,sku.ilike.%${clean}%`);
      const { data } = await q;
      if (run === seq.current) setResults((data ?? []) as ProductRef[]);
    }, query ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [query, open, accountId]);

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        placeholder={t('addProduct')}
        className="pl-8"
      />
      {open ? (
        <ul className="absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-auto rounded-lg border border-border bg-popover p-1 shadow-tile-hover">
          {results.length === 0 ? (
            <li className="px-2 py-2 text-xs text-muted-foreground">{t('noProductsFound')}</li>
          ) : (
            results.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onPick(p);
                    setQuery('');
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
                >
                  <span className="truncate">{p.name}</span>
                  <span className="num shrink-0 text-xs text-muted-foreground">
                    {formatMoney(p.price, p.currency)}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
