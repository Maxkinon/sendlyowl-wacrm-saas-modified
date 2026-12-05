'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ArrowDownLeft, ArrowUpRight, ChevronDown, Loader2, RefreshCw, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/dashboard/skeleton';
import { cn } from '@/lib/utils';
import { CodeBlock } from './copy-field';

interface Delivery {
  id: string;
  direction: 'outbound' | 'inbound';
  endpoint_id: string | null;
  inbound_id: string | null;
  event: string;
  success: boolean;
  status_code: number | null;
  error: string | null;
  duration_ms: number | null;
  request_body: unknown;
  response_body: string | null;
  created_at: string;
}

export interface ActivityFilter {
  endpointId?: string;
  inboundId?: string;
}

const FILTERS = ['all', 'outbound', 'inbound', 'failed'] as const;

export function ActivityLog({
  filter,
  onClearFilter,
}: {
  filter: ActivityFilter | null;
  onClearFilter: () => void;
}) {
  const t = useTranslations('Integrations.activity');
  const format = useFormatter();
  const [kind, setKind] = useState<(typeof FILTERS)[number]>('all');
  const [rows, setRows] = useState<Delivery[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRows(null);
    const sp = new URLSearchParams({ limit: '100' });
    if (kind === 'outbound' || kind === 'inbound') sp.set('direction', kind);
    if (kind === 'failed') sp.set('status', 'failed');
    if (filter?.endpointId) sp.set('endpoint_id', filter.endpointId);
    if (filter?.inboundId) sp.set('inbound_id', filter.inboundId);
    const res = await fetch(`/api/integrations/deliveries?${sp}`);
    const json = await res.json().catch(() => ({}));
    setRows(res.ok ? (json.data as Delivery[]) : []);
  }, [kind, filter]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function resend(d: Delivery) {
    setBusy(d.id);
    const res = await fetch(`/api/integrations/deliveries/${d.id}`, { method: 'POST' });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (res.ok && json.data?.success) toast.success(t('resent'));
    else toast.error(t('resendFailed', { reason: json.data?.error ?? json.error ?? '—' }));
    load();
  }

  return (
    <section className="tile space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{t('title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('description')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="size-3.5" />
          {t('refresh')}
        </Button>
      </header>

      <div className="flex flex-wrap items-center gap-1">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setKind(f)}
            className={cn(
              'rounded-md px-2.5 py-1 text-sm transition-colors',
              kind === f
                ? 'bg-primary/12 font-medium text-primary'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {t(`filters.${f}`)}
          </button>
        ))}
        {filter ? (
          <button
            type="button"
            onClick={onClearFilter}
            className="ml-2 inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {t('filteredOne')}
            <X className="size-3" />
          </button>
        ) : null}
      </div>

      {rows === null ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-11 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          {t('empty')}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {rows.map((d) => {
            const Icon = d.direction === 'outbound' ? ArrowUpRight : ArrowDownLeft;
            const expanded = open === d.id;
            return (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : d.id)}
                  className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/50"
                >
                  <Icon
                    className={cn('size-4', d.success ? 'text-status-good' : 'text-status-critical')}
                    aria-label={t(d.direction)}
                  />
                  <span className="min-w-0">
                    <span className="num block truncate text-xs font-medium text-foreground">{d.event}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {d.error ?? (d.success ? t('ok') : t('failed'))}
                    </span>
                  </span>
                  <span className="num text-right text-xs text-muted-foreground">
                    <span
                      className={cn(
                        'mr-2 rounded px-1.5 py-0.5',
                        d.success ? 'bg-status-good/12 text-status-good' : 'bg-status-critical/12 text-status-critical',
                      )}
                    >
                      {d.status_code ?? '—'}
                    </span>
                    {d.duration_ms != null ? `${d.duration_ms}ms` : ''}
                  </span>
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <span className="num hidden sm:inline">
                      {format.dateTime(new Date(d.created_at), {
                        day: 'numeric',
                        month: 'short',
                        hour: 'numeric',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                    <ChevronDown className={cn('size-4 transition-transform', expanded && 'rotate-180')} />
                  </span>
                </button>
                {expanded ? (
                  <div className="space-y-2 border-t border-border bg-muted/20 px-3 py-3">
                    <p className="eyebrow text-muted-foreground">{t('request')}</p>
                    <CodeBlock>{JSON.stringify(d.request_body, null, 2)}</CodeBlock>
                    {d.response_body ? (
                      <>
                        <p className="eyebrow text-muted-foreground">{t('response')}</p>
                        <CodeBlock>{d.response_body}</CodeBlock>
                      </>
                    ) : null}
                    {d.direction === 'outbound' ? (
                      <Button size="sm" variant="outline" onClick={() => resend(d)} disabled={busy === d.id}>
                        {busy === d.id ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
                        {t('resend')}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
