'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  KeyRound,
  Loader2,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Send,
  Trash2,
  Webhook,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/dashboard/skeleton';
import { cn } from '@/lib/utils';
import { CodeBlock, CopyField } from './copy-field';

export interface Endpoint {
  id: string;
  name: string | null;
  description: string | null;
  url: string;
  events: string[];
  is_active: boolean;
  last_delivery_at: string | null;
  failure_count: number;
  created_at: string;
}

interface EventInfo {
  id: string;
  description: string;
}

const AUTO_DISABLE_AT = 15;

const VERIFY_SNIPPET = `// Node.js — verify a Sendly delivery
const crypto = require('crypto');

function verify(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const expected = crypto
    .createHmac('sha256', secret)
    .update(\`\${parts.t}.\${rawBody}\`)
    .digest('hex');
  const fresh = Math.abs(Date.now() / 1000 - Number(parts.t)) < 300;
  return fresh && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}

// header: X-Sendly-Signature: t=<unix>,v1=<hex>`;

export function OutboundWebhooks({ onActivity }: { onActivity: (endpointId: string) => void }) {
  const t = useTranslations('Integrations.outbound');
  const format = useFormatter();
  const [endpoints, setEndpoints] = useState<Endpoint[] | null>(null);
  const [events, setEvents] = useState<EventInfo[]>([]);
  const [editing, setEditing] = useState<Endpoint | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/integrations/webhooks');
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? t('loadFailed'));
      setEndpoints([]);
      return;
    }
    setEndpoints(json.data as Endpoint[]);
    setEvents(json.events as EventInfo[]);
  }, [t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function patch(e: Endpoint, body: Record<string, unknown>) {
    setBusy(e.id);
    const res = await fetch(`/api/integrations/webhooks/${e.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      toast.error(json.error ?? t('saveFailed'));
      return null;
    }
    setEndpoints((list) => list?.map((x) => (x.id === e.id ? (json.data as Endpoint) : x)) ?? list);
    return json.data as Endpoint & { secret?: string };
  }

  async function test(e: Endpoint) {
    setBusy(e.id);
    const res = await fetch(`/api/integrations/webhooks/${e.id}`, { method: 'POST' });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (res.ok && json.data?.success) {
      toast.success(t('testOk', { status: json.data.statusCode ?? 200, ms: json.data.durationMs }));
    } else {
      toast.error(t('testFailed', { reason: json.data?.error ?? json.error ?? '—' }));
    }
    load();
  }

  async function remove(e: Endpoint) {
    if (!window.confirm(t('confirmDelete', { url: e.url }))) return;
    const res = await fetch(`/api/integrations/webhooks/${e.id}`, { method: 'DELETE' });
    if (!res.ok) {
      toast.error(t('saveFailed'));
      return;
    }
    toast.success(t('deleted'));
    load();
  }

  return (
    <section className="tile space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-base font-semibold">{t('title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('description')}</p>
        </div>
        <Button
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          <Plus className="size-4" />
          {t('add')}
        </Button>
      </header>

      {endpoints === null ? (
        <div className="space-y-2">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : endpoints.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-10 text-center">
          <Webhook className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">{t('emptyTitle')}</p>
          <p className="max-w-md text-xs text-muted-foreground">{t('emptyHint')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {endpoints.map((e) => {
            const disabled = !e.is_active && e.failure_count >= AUTO_DISABLE_AT;
            return (
              <li key={e.id} className="flex flex-wrap items-center gap-3 px-3 py-3 sm:flex-nowrap">
                <span
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    e.is_active ? (e.failure_count > 0 ? 'bg-status-warning' : 'bg-status-good') : 'bg-muted-foreground/40',
                  )}
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{e.name || new URL(e.url).hostname}</p>
                  <p className="num truncate text-xs text-muted-foreground">{e.url}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t('eventsCount', { count: e.events.length })}
                    {' · '}
                    {disabled
                      ? t('autoDisabled')
                      : !e.is_active
                        ? t('paused')
                        : e.last_delivery_at
                          ? t('lastDelivery', {
                              when: format.relativeTime(new Date(e.last_delivery_at), new Date()),
                            })
                          : t('neverDelivered')}
                    {e.failure_count > 0 && e.is_active ? ` · ${t('failures', { count: e.failure_count })}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="outline" onClick={() => test(e)} disabled={busy === e.id}>
                    {busy === e.id ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                    {t('test')}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      aria-label={t('more')}
                    >
                      <MoreHorizontal className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuItem
                        onClick={() => {
                          setEditing(e);
                          setFormOpen(true);
                        }}
                      >
                        <Pencil />
                        {t('edit')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => onActivity(e.id)}>
                        <Webhook />
                        {t('viewActivity')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => patch(e, { is_active: !e.is_active })}>
                        {e.is_active ? <Pause /> : <Play />}
                        {e.is_active ? t('pause') : t('resume')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={async () => {
                          if (!window.confirm(t('confirmRotate'))) return;
                          const updated = await patch(e, { rotate_secret: true });
                          if (updated?.secret) setSecret(updated.secret);
                        }}
                      >
                        <KeyRound />
                        {t('rotate')}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onClick={() => remove(e)}>
                        <Trash2 />
                        {t('delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <details className="group rounded-lg border border-border px-3 py-2 text-sm">
        <summary className="cursor-pointer font-medium text-foreground">{t('howTitle')}</summary>
        <div className="mt-2 space-y-2 text-muted-foreground">
          <p>{t('howBody')}</p>
          <CodeBlock>{VERIFY_SNIPPET}</CodeBlock>
        </div>
      </details>

      <EndpointDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        endpoint={editing}
        events={events}
        onSaved={(newSecret) => {
          load();
          if (newSecret) setSecret(newSecret);
        }}
      />

      <Dialog open={!!secret} onOpenChange={(open) => !open && setSecret(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('secretTitle')}</DialogTitle>
            <DialogDescription>{t('secretBody')}</DialogDescription>
          </DialogHeader>
          {secret ? <CopyField value={secret} /> : null}
          <DialogFooter>
            <Button onClick={() => setSecret(null)}>{t('secretDone')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function EndpointDialog({
  open,
  onOpenChange,
  endpoint,
  events,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpoint: Endpoint | null;
  events: EventInfo[];
  onSaved: (secret: string | null) => void;
}) {
  const t = useTranslations('Integrations.outbound');
  const tEvents = useTranslations('Integrations.events');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setName(endpoint?.name ?? '');
    setUrl(endpoint?.url ?? '');
    setSelected(endpoint?.events ?? ['message.received', 'order.created']);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, endpoint]);

  const groups = useMemo(() => {
    const map = new Map<string, EventInfo[]>();
    for (const e of events) {
      const g = e.id.split('.')[0];
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(e);
    }
    return [...map.entries()];
  }, [events]);

  const toggle = (id: string, on: boolean) =>
    setSelected((s) => (on ? [...new Set([...s, id])] : s.filter((x) => x !== id)));

  async function save() {
    setSaving(true);
    const res = await fetch(
      endpoint ? `/api/integrations/webhooks/${endpoint.id}` : '/api/integrations/webhooks',
      {
        method: endpoint ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, url: url.trim(), events: selected }),
      },
    );
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      toast.error(json.error ?? t('saveFailed'));
      return;
    }
    toast.success(endpoint ? t('updated') : t('created'));
    onOpenChange(false);
    onSaved((json.data?.secret as string | undefined) ?? null);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{endpoint ? t('editTitle') : t('addTitle')}</DialogTitle>
          <DialogDescription>{t('dialogDesc')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t('url')}</Label>
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://hooks.zapier.com/hooks/catch/…"
              className="num"
            />
            <p className="text-xs text-muted-foreground">{t('urlHint')}</p>
          </div>
          <div className="space-y-1.5">
            <Label>{t('name')}</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('namePlaceholder')} />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>{t('events')}</Label>
              <button
                type="button"
                className="text-xs font-medium text-primary hover:underline"
                onClick={() =>
                  setSelected(selected.length === events.length ? [] : events.map((e) => e.id))
                }
              >
                {selected.length === events.length ? t('selectNone') : t('selectAll')}
              </button>
            </div>
            <div className="space-y-3 rounded-lg border border-border p-3">
              {groups.map(([group, list]) => (
                <fieldset key={group} className="space-y-1.5">
                  <legend className="eyebrow mb-1 text-muted-foreground">{tEvents(`groups.${group}`)}</legend>
                  {list.map((e) => (
                    <label key={e.id} className="flex cursor-pointer items-start gap-2.5 text-sm">
                      <Checkbox
                        checked={selected.includes(e.id)}
                        onCheckedChange={(v) => toggle(e.id, v === true)}
                        className="mt-0.5"
                      />
                      <span className="min-w-0">
                        <span className="num block text-xs font-medium text-foreground">{e.id}</span>
                        <span className="block text-xs text-muted-foreground">
                          {tEvents.has(`list.${e.id}`) ? tEvents(`list.${e.id}`) : e.description}
                        </span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button onClick={save} disabled={saving || !url.trim() || selected.length === 0}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {endpoint ? t('save') : t('create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
