'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { ChevronLeft, ChevronRight, Plus, Search, ShoppingBag } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/dashboard/skeleton';
import { OrderDetailSheet } from '@/components/commerce/order-detail-sheet';
import { OrderFormDialog } from '@/components/commerce/order-form-dialog';
import {
  PAYMENT_STATUSES,
  StatusChip,
  contactLabel,
  formatMoney,
  type OrderRow,
} from '@/components/commerce/shared';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 25;
const STATUS_TABS = ['all', 'pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'] as const;

interface Stats {
  count: number;
  revenue: number;
  unpaid: number;
  toFulfil: number;
  currency: string;
}

export default function OrdersPage() {
  return (
    <Suspense fallback={null}>
      <OrdersPageInner />
    </Suspense>
  );
}

function OrdersPageInner() {
  const t = useTranslations('Orders');
  const tc = useTranslations('Commerce');
  const format = useFormatter();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { accountId, defaultCurrency, canSendMessages } = useAuth();

  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(0);
  const [status, setStatus] = useState<string>('all');
  const [payment, setPayment] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [stats, setStats] = useState<Stats | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<OrderRow | null>(null);
  const [selected, setSelected] = useState<OrderRow | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    const run = ++seq.current;
    const sp = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (status !== 'all') sp.set('status', status);
    if (payment !== 'all') sp.set('payment_status', payment);
    if (debounced) sp.set('q', debounced);
    const res = await fetch(`/api/orders?${sp}`);
    const json = await res.json().catch(() => ({}));
    if (run !== seq.current) return;
    setOrders(res.ok ? (json.data as OrderRow[]) : []);
    setCount(res.ok ? (json.count ?? 0) : 0);
  }, [page, status, payment, debounced]);

  const loadStats = useCallback(async () => {
    if (!accountId) return;
    const since = new Date();
    since.setDate(since.getDate() - 30);
    const { data } = await createClient()
      .from('orders')
      .select('status, payment_status, total, currency')
      .eq('account_id', accountId)
      .gte('created_at', since.toISOString())
      .limit(2000);
    const rows = (data ?? []) as { status: string; payment_status: string; total: number; currency: string }[];
    // Money totals use the currency most orders are in; adding up
    // different currencies would be wrong.
    const byCurrency = new Map<string, number>();
    for (const r of rows) byCurrency.set(r.currency, (byCurrency.get(r.currency) ?? 0) + 1);
    const cur =
      [...byCurrency.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (defaultCurrency || 'USD');
    const live = rows.filter((r) => r.status !== 'cancelled' && r.status !== 'refunded');
    setStats({
      count: live.length,
      revenue: live
        .filter((r) => r.payment_status === 'paid' && r.currency === cur)
        .reduce((s, r) => s + Number(r.total), 0),
      unpaid: live
        .filter((r) => r.payment_status !== 'paid' && r.currency === cur)
        .reduce((s, r) => s + Number(r.total), 0),
      toFulfil: live.filter((r) => ['pending', 'confirmed', 'processing'].includes(r.status)).length,
      currency: cur,
    });
  }, [accountId, defaultCurrency]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadStats();
  }, [loadStats]);

  // Deep link: /orders?new=1 opens the create dialog.
  useEffect(() => {
    if (searchParams.get('new') === '1') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setEditing(null);
      setFormOpen(true);
      router.replace('/orders', { scroll: false });
    }
  }, [searchParams, router]);

  const refresh = () => {
    load();
    loadStats();
  };

  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const tiles = useMemo(
    () =>
      stats
        ? [
            { key: 'orders30', value: format.number(stats.count) },
            { key: 'revenue30', value: formatMoney(stats.revenue, stats.currency) },
            { key: 'unpaid30', value: formatMoney(stats.unpaid, stats.currency) },
            { key: 'toFulfil', value: format.number(stats.toFulfil) },
          ]
        : null,
    [stats, format],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow text-muted-foreground">{t('eyebrow')}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle', { count })}</p>
        </div>
        {canSendMessages ? (
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="size-4" />
            {t('newOrder')}
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {(tiles ?? Array.from({ length: 4 }, (_, i) => ({ key: `s${i}`, value: null }))).map((tile) => (
          <div key={tile.key} className="tile min-w-0 !p-4">
            {tile.value === null ? (
              <>
                <Skeleton className="h-3 w-24" />
                <Skeleton className="mt-3 h-7 w-20" />
              </>
            ) : (
              <>
                <p className="eyebrow text-muted-foreground">{t(`stats.${tile.key}`)}</p>
                <p className="num mt-2 truncate text-lg font-semibold sm:text-2xl">{tile.value}</p>
              </>
            )}
          </div>
        ))}
      </div>

      <div className="tile !p-0">
        <div className="flex flex-col gap-3 border-b border-border p-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="-mx-1 flex gap-1 overflow-x-auto px-1">
            {STATUS_TABS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setStatus(s);
                  setPage(0);
                }}
                className={cn(
                  'rounded-md px-2.5 py-1 text-sm whitespace-nowrap transition-colors',
                  status === s
                    ? 'bg-primary/12 font-medium text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {s === 'all' ? t('allStatuses') : tc(`orderStatus.${s}`)}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1 lg:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
                placeholder={t('search')}
                className="pl-8"
              />
            </div>
            <Select
              value={payment}
              onValueChange={(v) => {
                if (!v) return;
                setPayment(v);
                setPage(0);
              }}
            >
              <SelectTrigger className="w-40">
                <SelectValue>
                  {(v: string) => (v === 'all' ? t('allPayments') : tc(`paymentStatus.${v}`))}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('allPayments')}</SelectItem>
                {PAYMENT_STATUSES.map((p) => (
                  <SelectItem key={p} value={p}>
                    {tc(`paymentStatus.${p}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {orders === null ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
            <span className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <ShoppingBag className="size-5" />
            </span>
            <p className="font-medium">{debounced || status !== 'all' ? t('noMatches') : t('emptyTitle')}</p>
            <p className="max-w-sm text-sm text-muted-foreground">{t('emptyHint')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="eyebrow border-b border-border text-left text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">{t('col.order')}</th>
                  <th className="px-4 py-2.5 font-medium">{t('col.customer')}</th>
                  <th className="px-4 py-2.5 font-medium">{t('col.items')}</th>
                  <th className="px-4 py-2.5 text-right font-medium">{t('col.total')}</th>
                  <th className="px-4 py-2.5 font-medium">{t('col.payment')}</th>
                  <th className="px-4 py-2.5 font-medium">{t('col.status')}</th>
                  <th className="px-4 py-2.5 text-right font-medium">{t('col.date')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {orders.map((o) => (
                  <tr
                    key={o.id}
                    tabIndex={0}
                    onClick={() => setSelected(o)}
                    onKeyDown={(e) => e.key === 'Enter' && setSelected(o)}
                    className="cursor-pointer transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                  >
                    <td className="num px-4 py-3 font-medium">{o.order_number}</td>
                    <td className="max-w-[14rem] truncate px-4 py-3">
                      {contactLabel(o.contact, tc('form.noContact'))}
                    </td>
                    <td className="max-w-[16rem] truncate px-4 py-3 text-muted-foreground">
                      {o.items.length
                        ? `${o.items[0].name}${o.items.length > 1 ? ` +${o.items.length - 1}` : ''}`
                        : '—'}
                    </td>
                    <td className="num px-4 py-3 text-right font-medium">{formatMoney(o.total, o.currency)}</td>
                    <td className="px-4 py-3">
                      <StatusChip kind="payment" value={o.payment_status} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusChip kind="order" value={o.status} />
                    </td>
                    <td className="num px-4 py-3 text-right text-xs text-muted-foreground">
                      {format.dateTime(new Date(o.created_at), { day: 'numeric', month: 'short' })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {count > PAGE_SIZE ? (
          <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-sm text-muted-foreground">
            <span className="num">{t('pageOf', { current: page + 1, total: totalPages })}</span>
            <div className="flex gap-1.5">
              <Button size="icon" variant="outline" className="size-8" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                size="icon"
                variant="outline"
                className="size-8"
                disabled={page >= totalPages - 1}
                onClick={() => setPage((p) => p + 1)}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <OrderFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        order={editing}
        onSaved={(o) => {
          refresh();
          if (editing) setSelected(o);
        }}
      />
      <OrderDetailSheet
        order={selected}
        onOpenChange={(open) => !open && setSelected(null)}
        onChanged={(o) => {
          setSelected(o);
          setOrders((list) => list?.map((x) => (x.id === o.id ? o : x)) ?? list);
          loadStats();
        }}
        onEdit={(o) => {
          setEditing(o);
          setSelected(null);
          setFormOpen(true);
        }}
        onDeleted={() => {
          setSelected(null);
          refresh();
        }}
      />
    </div>
  );
}

