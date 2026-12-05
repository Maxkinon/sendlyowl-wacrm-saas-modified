'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { CalendarClock, Check, MapPin, MessageSquare, MoreHorizontal, Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/dashboard/skeleton';
import { BookingFormDialog } from '@/components/commerce/booking-form-dialog';
import {
  StatusChip,
  contactLabel,
  formatMoney,
  type BookingRow,
} from '@/components/commerce/shared';
import { cn } from '@/lib/utils';

const VIEWS = ['today', 'week', 'upcoming', 'past'] as const;
type View = (typeof VIEWS)[number];

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function startOfWeek(d: Date): Date {
  // Monday-based week.
  const x = startOfDay(d);
  const day = (x.getDay() + 6) % 7;
  return addDays(x, -day);
}

function rangeFor(view: View, now: Date): { from?: Date; to?: Date; desc?: boolean } {
  switch (view) {
    case 'today':
      return { from: startOfDay(now), to: addDays(startOfDay(now), 1) };
    case 'week':
      return { from: startOfWeek(now), to: addDays(startOfWeek(now), 7) };
    case 'upcoming':
      return { from: now };
    case 'past':
      return { to: now, desc: true };
  }
}

export default function BookingsPage() {
  const t = useTranslations('Bookings');
  const tc = useTranslations('Commerce');
  const format = useFormatter();
  const { canSendMessages, canEditSettings } = useAuth();

  const [view, setView] = useState<View>('week');
  const [bookings, setBookings] = useState<BookingRow[] | null>(null);
  const [summary, setSummary] = useState<{ today: number; week: number; pending: number } | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<BookingRow | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const run = ++seq.current;
    setBookings(null);
    const { from, to, desc } = rangeFor(view, new Date());
    const sp = new URLSearchParams({ limit: '300' });
    if (from) sp.set('from', from.toISOString());
    if (to) sp.set('to', to.toISOString());
    if (desc) sp.set('order', 'desc');
    const res = await fetch(`/api/bookings?${sp}`);
    const json = await res.json().catch(() => ({}));
    if (run !== seq.current) return;
    setBookings(res.ok ? (json.data as BookingRow[]) : []);
  }, [view]);

  const loadSummary = useCallback(async () => {
    const now = new Date();
    const sp = new URLSearchParams({
      from: startOfWeek(now).toISOString(),
      to: addDays(startOfWeek(now), 7).toISOString(),
      limit: '500',
    });
    const res = await fetch(`/api/bookings?${sp}`);
    if (!res.ok) return;
    const rows = ((await res.json()).data ?? []) as BookingRow[];
    const dayStart = startOfDay(now).getTime();
    const dayEnd = addDays(startOfDay(now), 1).getTime();
    const active = rows.filter((b) => b.status !== 'cancelled');
    setSummary({
      today: active.filter((b) => {
        const s = new Date(b.starts_at).getTime();
        return s >= dayStart && s < dayEnd;
      }).length,
      week: active.length,
      pending: rows.filter((b) => b.status === 'pending').length,
    });
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSummary();
  }, [loadSummary]);

  const refresh = () => {
    load();
    loadSummary();
  };

  async function setStatus(b: BookingRow, status: string) {
    const res = await fetch(`/api/bookings/${b.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? tc('form.saveFailed'));
      return;
    }
    setBookings((list) => list?.map((x) => (x.id === b.id ? (json.data as BookingRow) : x)) ?? list);
    loadSummary();
  }

  async function remove(b: BookingRow) {
    if (!window.confirm(t('confirmDelete', { service: b.service_name }))) return;
    const res = await fetch(`/api/bookings/${b.id}`, { method: 'DELETE' });
    if (!res.ok) {
      toast.error(tc('form.saveFailed'));
      return;
    }
    toast.success(t('deleted'));
    refresh();
  }

  const groups = useMemo(() => {
    const map = new Map<string, { day: Date; items: BookingRow[] }>();
    for (const b of bookings ?? []) {
      const day = startOfDay(new Date(b.starts_at));
      const key = day.toISOString();
      if (!map.has(key)) map.set(key, { day, items: [] });
      map.get(key)!.items.push(b);
    }
    return [...map.values()];
  }, [bookings]);

  const todayKey = startOfDay(new Date()).getTime();
  const time = (iso: string) => format.dateTime(new Date(iso), { hour: 'numeric', minute: '2-digit' });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow text-muted-foreground">{t('eyebrow')}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        {canSendMessages ? (
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="size-4" />
            {t('newBooking')}
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-3 gap-3 lg:gap-4">
        {(['today', 'week', 'pending'] as const).map((k) => (
          <div key={k} className="tile min-w-0 !p-4">
            <p className="eyebrow text-muted-foreground">{t(`stats.${k}`)}</p>
            {summary ? (
              <p
                className={cn(
                  'num mt-2 text-2xl font-semibold',
                  k === 'pending' && summary.pending > 0 && 'text-status-warning',
                )}
              >
                {format.number(summary[k])}
              </p>
            ) : (
              <Skeleton className="mt-3 h-7 w-12" />
            )}
          </div>
        ))}
      </div>

      <div className="tile !p-0">
        <div className="flex gap-1 overflow-x-auto border-b border-border p-3">
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={cn(
                'rounded-md px-2.5 py-1 text-sm whitespace-nowrap transition-colors',
                view === v
                  ? 'bg-primary/12 font-medium text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {t(`views.${v}`)}
            </button>
          ))}
        </div>

        {bookings === null ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : bookings.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
            <span className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <CalendarClock className="size-5" />
            </span>
            <p className="font-medium">{t(`empty.${view}`)}</p>
            <p className="max-w-sm text-sm text-muted-foreground">{t('emptyHint')}</p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {groups.map((g) => (
              <section key={g.day.toISOString()}>
                <h2 className="eyebrow sticky top-0 z-[1] bg-card/95 px-4 pt-4 pb-2 text-muted-foreground backdrop-blur">
                  {g.day.getTime() === todayKey
                    ? t('todayLabel')
                    : format.dateTime(g.day, { weekday: 'long', day: 'numeric', month: 'short' })}
                  <span className="ml-2 text-muted-foreground/70">{g.items.length}</span>
                </h2>
                <ul className="px-2 pb-2">
                  {g.items.map((b) => (
                    <li
                      key={b.id}
                      className={cn(
                        'grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-muted/50 sm:grid-cols-[6.5rem_minmax(0,1fr)_auto_auto]',
                        (b.status === 'cancelled' || b.status === 'no_show') && 'opacity-60',
                      )}
                    >
                      <button
                        type="button"
                        className="num text-left text-sm"
                        onClick={() => {
                          setEditing(b);
                          setFormOpen(true);
                        }}
                      >
                        <span className="block font-semibold text-foreground">{time(b.starts_at)}</span>
                        <span className="block text-xs text-muted-foreground">{time(b.ends_at)}</span>
                      </button>
                      <button
                        type="button"
                        className="min-w-0 text-left"
                        onClick={() => {
                          setEditing(b);
                          setFormOpen(true);
                        }}
                      >
                        <span className="block truncate text-sm font-medium text-foreground">{b.service_name}</span>
                        <span className="flex items-center gap-2 truncate text-xs text-muted-foreground">
                          {contactLabel(b.contact, tc('form.noContact'))}
                          {b.location ? (
                            <span className="inline-flex items-center gap-0.5">
                              <MapPin className="size-3" />
                              {b.location}
                            </span>
                          ) : null}
                          {b.price != null ? <span className="num">{formatMoney(b.price, b.currency)}</span> : null}
                        </span>
                      </button>
                      <StatusChip kind="booking" value={b.status} className="hidden sm:inline-flex" />
                      {canSendMessages ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                            aria-label={t('actions')}
                          >
                            <MoreHorizontal className="size-4" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            {b.status !== 'confirmed' ? (
                              <DropdownMenuItem onClick={() => setStatus(b, 'confirmed')}>
                                <Check />
                                {t('confirm')}
                              </DropdownMenuItem>
                            ) : null}
                            {b.status !== 'completed' ? (
                              <DropdownMenuItem onClick={() => setStatus(b, 'completed')}>
                                <Check />
                                {t('markCompleted')}
                              </DropdownMenuItem>
                            ) : null}
                            {b.status !== 'no_show' ? (
                              <DropdownMenuItem onClick={() => setStatus(b, 'no_show')}>
                                <X />
                                {t('markNoShow')}
                              </DropdownMenuItem>
                            ) : null}
                            {b.status !== 'cancelled' ? (
                              <DropdownMenuItem onClick={() => setStatus(b, 'cancelled')}>
                                <X />
                                {t('cancelBooking')}
                              </DropdownMenuItem>
                            ) : null}
                            {b.conversation_id ? (
                              <DropdownMenuItem render={<Link href={`/inbox?c=${b.conversation_id}`} />}>
                                <MessageSquare />
                                {tc('detail.openChat')}
                              </DropdownMenuItem>
                            ) : null}
                            {canEditSettings ? (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem variant="destructive" onClick={() => remove(b)}>
                                  <Trash2 />
                                  {tc('detail.delete')}
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      <BookingFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        booking={editing}
        onSaved={() => refresh()}
      />
    </div>
  );
}
