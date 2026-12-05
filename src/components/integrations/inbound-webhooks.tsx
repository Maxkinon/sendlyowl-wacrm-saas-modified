'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  ArrowDownToLine,
  KeyRound,
  Loader2,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
  Webhook,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/dashboard/skeleton';
import { cn } from '@/lib/utils';
import { CodeBlock, CopyField } from './copy-field';
import { TemplateParams, eventPathsOf } from '@/components/automations/event-fields';

type Mapping = Record<string, string | string[]>;

export interface InboundHookRow {
  id: string;
  name: string;
  action: string;
  mapping: Mapping;
  url: string | null;
  is_active: boolean;
  received_count: number;
  failure_count: number;
  last_received_at: string | null;
  created_at: string;
  phone_mode?: 'plus' | 'digits' | 'country';
  default_country?: string | null;
  template_config?: { template_name?: string; language?: string; params?: string[]; tags?: string[] } | null;
  last_payload?: unknown;
  last_payload_at?: string | null;
}

interface ActionInfo {
  id: string;
  fields: string[];
}
interface Preset {
  id: string;
  action: string;
  mapping: Mapping;
}

const EXAMPLES: Record<string, string> = {
  'message.send_template': `{
  "transaction_id": "TXN-88231",
  "name": "Rahim Uddin",
  "phone": "917029622169",
  "amount": 500,
  "campaign": "Flood relief"
}`,
  'event.only': `{
  "id": "EVT-1001",
  "phone": "917029622169",
  "name": "Rahim Uddin",
  "type": "donation",
  "amount": 500
}`,
  'contact.upsert': `{
  "phone": "+8801712345678",
  "name": "Ayesha Rahman",
  "email": "ayesha@example.com",
  "tags": "website, lead"
}`,
  'order.create': `{
  "external_id": "WEB-1042",
  "phone": "+8801712345678",
  "name": "Ayesha Rahman",
  "currency": "BDT",
  "items": [
    { "name": "Hair spa", "quantity": 1, "price": 1500 },
    { "name": "Argan oil", "quantity": 2, "price": 650 }
  ],
  "shipping": 60,
  "payment_status": "paid"
}`,
  'booking.create': `{
  "external_id": "CAL-77",
  "phone": "+8801712345678",
  "name": "Ayesha Rahman",
  "service_name": "Bridal makeup trial",
  "starts_at": "2026-12-01T15:00:00+06:00",
  "duration_minutes": 90,
  "price": 3000
}`,
  'ticket.create': `{
  "phone": "+8801712345678",
  "subject": "Order arrived damaged",
  "description": "The bottle was broken.",
  "priority": "high",
  "category": "order"
}`,
};

const mappingToText = (v: string | string[] | undefined) =>
  Array.isArray(v) ? v.join(', ') : (v ?? '');

export function InboundWebhooks({ onActivity }: { onActivity: (inboundId: string) => void }) {
  const t = useTranslations('Integrations.inbound');
  const format = useFormatter();
  const [hooks, setHooks] = useState<InboundHookRow[] | null>(null);
  const [actions, setActions] = useState<ActionInfo[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<InboundHookRow | null>(null);
  const [example, setExample] = useState<InboundHookRow | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/integrations/inbound');
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? t('loadFailed'));
      setHooks([]);
      return;
    }
    setHooks(json.data as InboundHookRow[]);
    setActions(json.actions as ActionInfo[]);
    setPresets(json.presets as Preset[]);
  }, [t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function patch(h: InboundHookRow, body: Record<string, unknown>) {
    const res = await fetch(`/api/integrations/inbound/${h.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? t('saveFailed'));
      return;
    }
    setHooks((list) => list?.map((x) => (x.id === h.id ? (json.data as InboundHookRow) : x)) ?? list);
  }

  async function remove(h: InboundHookRow) {
    if (!window.confirm(t('confirmDelete', { name: h.name }))) return;
    const res = await fetch(`/api/integrations/inbound/${h.id}`, { method: 'DELETE' });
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

      {hooks === null ? (
        <div className="space-y-2">
          <Skeleton className="h-20 w-full" />
        </div>
      ) : hooks.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-10 text-center">
          <ArrowDownToLine className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium">{t('emptyTitle')}</p>
          <p className="max-w-md text-xs text-muted-foreground">{t('emptyHint')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {hooks.map((h) => (
            <li key={h.id} className="space-y-2 px-3 py-3">
              <div className="flex items-center gap-3">
                <span
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    h.is_active ? 'bg-status-good' : 'bg-muted-foreground/40',
                  )}
                  aria-hidden
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {h.name}
                    <span className="eyebrow ml-2 text-muted-foreground">{t(`actions.${h.action}`)}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {h.is_active ? null : `${t('paused')} · `}
                    {t('received', { count: h.received_count })}
                    {h.failure_count ? ` · ${t('rejected', { count: h.failure_count })}` : ''}
                    {h.last_received_at
                      ? ` · ${t('lastReceived', {
                          when: format.relativeTime(new Date(h.last_received_at), new Date()),
                        })}`
                      : ''}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => setExample(h)}>
                  {t('example')}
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
                        setEditing(h);
                        setFormOpen(true);
                      }}
                    >
                      <Pencil />
                      {t('editMapping')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onActivity(h.id)}>
                      <Webhook />
                      {t('viewActivity')}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => patch(h, { is_active: !h.is_active })}>
                      {h.is_active ? <Pause /> : <Play />}
                      {h.is_active ? t('pause') : t('resume')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => window.confirm(t('confirmRotate')) && patch(h, { rotate_token: true })}
                    >
                      <KeyRound />
                      {t('rotate')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => remove(h)}>
                      <Trash2 />
                      {t('delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {h.url ? <CopyField value={h.url} /> : null}
            </li>
          ))}
        </ul>
      )}

      <InboundDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        hook={editing}
        actions={actions}
        presets={presets}
        onSaved={(h) => {
          load();
          if (!editing) setExample(h);
        }}
      />

      <Dialog open={!!example} onOpenChange={(open) => !open && setExample(null)}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('exampleTitle', { name: example?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('exampleBody')}</DialogDescription>
          </DialogHeader>
          {example?.url ? (
            <div className="space-y-3">
              <CopyField value={example.url} />
              {example.last_payload ? (
                <>
                  <p className="eyebrow text-muted-foreground">
                    {t('lastPayload', {
                      when: example.last_payload_at
                        ? format.relativeTime(new Date(example.last_payload_at), new Date())
                        : '',
                    })}
                  </p>
                  <CodeBlock>{JSON.stringify(example.last_payload, null, 2)}</CodeBlock>
                </>
              ) : null}
              <p className="eyebrow text-muted-foreground">{t('exampleBodyLabel')}</p>
              <CodeBlock>
                {Object.keys(example.mapping ?? {}).length
                  ? t('customMappingNote')
                  : (EXAMPLES[example.action] ?? '{}')}
              </CodeBlock>
              <p className="eyebrow text-muted-foreground">{t('curlLabel')}</p>
              <CodeBlock>
                {`curl -X POST '${example.url}' \\\n  -H 'Content-Type: application/json' \\\n  -d '${(EXAMPLES[example.action] ?? '{}').replace(/\n\s*/g, ' ')}'`}
              </CodeBlock>
              <p className="text-xs text-muted-foreground">{t('responseNote')}</p>
            </div>
          ) : null}
          <DialogFooter>
            <Button onClick={() => setExample(null)}>{t('done')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function InboundDialog({
  open,
  onOpenChange,
  hook,
  actions,
  presets,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hook: InboundHookRow | null;
  actions: ActionInfo[];
  presets: Preset[];
  onSaved: (h: InboundHookRow) => void;
}) {
  const t = useTranslations('Integrations.inbound');
  const [name, setName] = useState('');
  const [presetId, setPresetId] = useState('sendly-contact');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [showMapping, setShowMapping] = useState(false);
  const [saving, setSaving] = useState(false);
  const [phoneMode, setPhoneMode] = useState<'plus' | 'digits' | 'country'>('digits');
  const [country, setCountry] = useState('');
  const [tpl, setTpl] = useState<{ template_name: string; language: string; params: string[] }>({
    template_name: '',
    language: '',
    params: [],
  });
  const [tagsText, setTagsText] = useState('');

  const action = hook?.action ?? presets.find((p) => p.id === presetId)?.action ?? 'contact.upsert';
  const fields = actions.find((a) => a.id === action)?.fields ?? [];

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setPhoneMode(hook?.phone_mode ?? 'digits');
    setCountry(hook?.default_country ?? '');
    setTpl({
      template_name: hook?.template_config?.template_name ?? '',
      language: hook?.template_config?.language ?? '',
      params: hook?.template_config?.params ?? [],
    });
    setTagsText((hook?.template_config?.tags ?? []).join(', '));
    if (hook) {
      setName(hook.name);
      setMapping(Object.fromEntries(Object.entries(hook.mapping ?? {}).map(([k, v]) => [k, mappingToText(v)])));
      setShowMapping(true);
    } else {
      setName('');
      setPresetId('notify-template');
      setMapping({});
      setShowMapping(false);
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, hook]);

  function pickPreset(id: string) {
    setPresetId(id);
    const p = presets.find((x) => x.id === id);
    setMapping(Object.fromEntries(Object.entries(p?.mapping ?? {}).map(([k, v]) => [k, mappingToText(v)])));
    if (!name.trim()) setName(t(`presets.${id}`));
  }

  async function save() {
    setSaving(true);
    const cleaned: Mapping = {};
    for (const [k, v] of Object.entries(mapping)) {
      const paths = v.split(',').map((x) => x.trim()).filter(Boolean);
      if (paths.length === 1) cleaned[k] = paths[0];
      else if (paths.length > 1) cleaned[k] = paths;
    }
    const settings: Record<string, unknown> = {
      phone_mode: phoneMode,
      default_country: phoneMode === 'country' ? country : null,
    };
    if (action === 'message.send_template') {
      if (!tpl.template_name) {
        setSaving(false);
        toast.error(t('pickTemplateFirst'));
        return;
      }
      settings.template_config = {
        ...tpl,
        tags: tagsText.split(',').map((x) => x.trim()).filter(Boolean),
      };
    }
    const res = await fetch(hook ? `/api/integrations/inbound/${hook.id}` : '/api/integrations/inbound', {
      method: hook ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        hook
          ? { name, mapping: cleaned, ...settings }
          : { name, preset: presetId, mapping: cleaned, ...settings },
      ),
    });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      toast.error(json.error ?? t('saveFailed'));
      return;
    }
    toast.success(hook ? t('updated') : t('created'));
    onOpenChange(false);
    onSaved(json.data as InboundHookRow);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{hook ? t('editTitle') : t('addTitle')}</DialogTitle>
          <DialogDescription>{t('dialogDesc')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {!hook ? (
            <div className="space-y-1.5">
              <Label>{t('source')}</Label>
              <Select value={presetId} onValueChange={(v) => v && pickPreset(v)}>
                <SelectTrigger className="w-full">
                  <SelectValue>{(v: string) => t(`presets.${v}`)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {presets.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {t(`presets.${p.id}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {t('creates', { what: t(`actions.${action}`) })}
              </p>
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label>{t('name')}</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('namePlaceholder')} />
          </div>

          <div className="space-y-1.5">
            <Label>{t('phoneFormat')}</Label>
            <Select value={phoneMode} onValueChange={(v) => v && setPhoneMode(v as typeof phoneMode)}>
              <SelectTrigger className="w-full">
                <SelectValue>{(v: string) => t(`phoneModes.${v}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(['digits', 'plus', 'country'] as const).map((m) => (
                  <SelectItem key={m} value={m}>
                    {t(`phoneModes.${m}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {phoneMode === 'country' ? (
              <Input
                value={country}
                onChange={(e) => setCountry(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="880"
                className="num"
                aria-label={t('countryCode')}
              />
            ) : null}
            <p className="text-xs text-muted-foreground">{t(`phoneModeHints.${phoneMode}`)}</p>
          </div>

          {action === 'message.send_template' ? (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <Label>{t('templateToSend')}</Label>
              <TemplateParams
                templateName={tpl.template_name}
                language={tpl.language}
                params={tpl.params}
                onChange={setTpl}
                groups={['contact', 'event']}
                eventPaths={eventPathsOf(hook?.last_payload)}
              />
              <p className="text-xs text-muted-foreground">
                {hook?.last_payload
                  ? t('templateHelpWithSample', { icon: '{}', exEventAmount: '{{event.amount}}' })
                  : t('templateHelp', { slot: '{{n}}', exEventName: '{{event.name}}' })}
              </p>
              <Label className="pt-1">{t('addTags')}</Label>
              <Input value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="donor, flood-2026" />
            </div>
          ) : null}

          {action === 'event.only' ? (
            <p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">{t('eventOnlyHelp')}</p>
          ) : null}

          <div className="space-y-2">
            <button
              type="button"
              className="text-sm font-medium text-primary hover:underline"
              onClick={() => setShowMapping((s) => !s)}
            >
              {showMapping ? t('hideMapping') : t('showMapping')}
            </button>
            {showMapping ? (
              <div className="space-y-2 rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">{t('mappingHint')}</p>
                {fields.map((f) => (
                  <div key={f} className="grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-2">
                    <span className="num truncate text-xs font-medium text-foreground">{f}</span>
                    <Input
                      value={mapping[f] ?? ''}
                      onChange={(e) => setMapping((m) => ({ ...m, [f]: e.target.value }))}
                      placeholder={f}
                      className="num h-8 text-xs"
                    />
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button onClick={save} disabled={saving || !name.trim()}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {hook ? t('save') : t('create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
