"use client";

// ============================================================
// Building blocks shared by the Automation builder, the Flow
// builder and Incoming webhooks:
//   VariableField   — input/textarea with an "Insert variable" menu
//   TemplateParams  — one value per {{n}} of an approved template
//   EventTriggerFields — pick the webhook / status an event trigger
//                        listens for
// ============================================================

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Braces } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { VARIABLE_CATALOG } from "@/lib/automations/variables";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type VariableGroup = keyof typeof VARIABLE_CATALOG | "event";

/** Set by a builder so every VariableField offers the right variables. */
export const VariableContext = createContext<{ groups: VariableGroup[]; eventPaths: string[] }>({
  groups: ["contact", "message"],
  eventPaths: [],
});

/** Which variable groups make sense for a trigger. */
export function groupsForTrigger(trigger: string): VariableGroup[] {
  if (trigger === "webhook_received") return ["contact", "event", "order", "booking", "ticket"];
  if (trigger.startsWith("order_") || trigger === "payment_status_changed") return ["contact", "order"];
  if (trigger.startsWith("booking_")) return ["contact", "booking"];
  if (trigger === "ticket_created") return ["contact", "ticket"];
  return ["contact", "message"];
}

/** "a.b[0].c" paths of a sample body, as event.* variables. */
export function eventPathsOf(sample: unknown, prefix = "event", depth = 0, out: string[] = []): string[] {
  if (depth > 4 || out.length > 80 || sample === null || sample === undefined) return out;
  if (Array.isArray(sample)) {
    if (sample.length) eventPathsOf(sample[0], `${prefix}.0`, depth + 1, out);
    return out;
  }
  if (typeof sample === "object") {
    for (const [k, v] of Object.entries(sample as Record<string, unknown>)) {
      if (!/^[\w-]+$/.test(k)) continue;
      const path = `${prefix}.${k}`;
      if (v !== null && typeof v === "object") eventPathsOf(v, path, depth + 1, out);
      else out.push(path);
    }
  }
  return out;
}

export function VariableField({
  value,
  onChange,
  groups: groupsProp,
  eventPaths: eventPathsProp,
  placeholder,
  multiline,
  rows = 3,
  className,
  ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  groups?: VariableGroup[];
  eventPaths?: string[];
  placeholder?: string;
  multiline?: boolean;
  rows?: number;
  className?: string;
  ariaLabel?: string;
}) {
  const t = useTranslations("Automations.variables");
  const ctx = useContext(VariableContext);
  const groups = groupsProp ?? ctx.groups;
  const eventPaths = eventPathsProp ?? ctx.eventPaths;
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);

  const insert = (path: string) => {
    const token = `{{${path}}}`;
    const el = ref.current;
    if (!el) {
      onChange(`${value}${token}`);
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const fieldClass =
    "w-full rounded-md border border-border bg-muted px-2 py-1.5 pr-9 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none";

  return (
    <div className={cn("relative", className)}>
      {multiline ? (
        <textarea
          ref={ref}
          value={value}
          rows={rows}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className={cn(fieldClass, "resize-y")}
        />
      ) : (
        <input
          ref={ref}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className={fieldClass}
        />
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          className="absolute top-1.5 right-1.5 rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground"
          aria-label={t("insert")}
          title={t("insert")}
        >
          <Braces className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
          {groups.map((g) => {
            const items =
              g === "event"
                ? eventPaths
                : (VARIABLE_CATALOG[g as keyof typeof VARIABLE_CATALOG] ?? []);
            return (
              <DropdownMenuGroup key={g}>
                <DropdownMenuLabel className="eyebrow text-muted-foreground">{t(`groups.${g}`)}</DropdownMenuLabel>
                {g === "event" && items.length === 0 ? (
                  <DropdownMenuItem disabled className="text-xs">
                    {t("noSample")}
                  </DropdownMenuItem>
                ) : (
                  items.map((path) => (
                    <DropdownMenuItem key={path} onClick={() => insert(path)} className="num text-xs">
                      {path}
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuGroup>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// ── Template params ─────────────────────────────────────────

interface TemplateRow {
  id: string;
  name: string;
  language: string | null;
  status: string;
  body_text: string | null;
  category: string | null;
}

export function useApprovedTemplates(): TemplateRow[] | null {
  const { accountId } = useAuth();
  const [rows, setRows] = useState<TemplateRow[] | null>(null);
  useEffect(() => {
    if (!accountId) return;
    createClient()
      .from("message_templates")
      .select("id, name, language, status, body_text, category")
      .eq("account_id", accountId)
      .order("name")
      .then(({ data }) => setRows((data ?? []) as TemplateRow[]));
  }, [accountId]);
  return rows;
}

/** Highest {{n}} in a template body (0 when none). */
export function placeholderCount(body: string | null | undefined): number {
  let max = 0;
  for (const m of (body ?? "").matchAll(/\{\{\s*(\d+)\s*\}\}/g)) max = Math.max(max, Number(m[1]));
  return max;
}

/**
 * Template picker + one VariableField per {{n}}, with a live preview.
 * Values are plain strings ("Hi {{contact.name}}"); the engine fills
 * the variables at send time.
 */
export function TemplateParams({
  templateName,
  language,
  params,
  onChange,
  groups,
  eventPaths,
}: {
  templateName: string;
  language: string;
  params: string[];
  onChange: (patch: { template_name: string; language: string; params: string[] }) => void;
  groups?: VariableGroup[];
  eventPaths?: string[];
}) {
  const t = useTranslations("Automations.variables");
  const templates = useApprovedTemplates();
  const key = (n: string, l: string | null) => `${n}::${l ?? ""}`;
  const selected = templates?.find((x) => key(x.name, x.language) === key(templateName, language || null))
    ?? templates?.find((x) => x.name === templateName);
  const count = placeholderCount(selected?.body_text);

  const body = selected?.body_text ?? "";
  const preview = body
    ? body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => {
        const v = params[Number(n) - 1];
        return v || `{{${n}}}`;
      })
    : "";

  return (
    <div className="space-y-2">
      <select
        value={selected ? key(selected.name, selected.language) : ""}
        onChange={(e) => {
          const tpl = templates?.find((x) => key(x.name, x.language) === e.target.value);
          const n = placeholderCount(tpl?.body_text);
          onChange({
            template_name: tpl?.name ?? "",
            language: tpl?.language ?? "",
            params: Array.from({ length: n }, (_, i) => params[i] ?? ""),
          });
        }}
        className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
      >
        <option value="">{templates === null ? t("loadingTemplates") : t("pickTemplate")}</option>
        {(templates ?? []).map((tpl) => (
          <option key={tpl.id} value={key(tpl.name, tpl.language)} disabled={tpl.status !== "APPROVED"}>
            {tpl.name} · {tpl.language ?? "—"}
            {tpl.status !== "APPROVED" ? ` (${tpl.status.toLowerCase()})` : ""}
          </option>
        ))}
      </select>
      {templates && templates.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">{t("noTemplates")}</p>
      ) : null}
      {selected ? (
        <>
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-2">
              <span className="num text-xs text-muted-foreground">{`{{${i + 1}}}`}</span>
              <VariableField
                value={params[i] ?? ""}
                onChange={(v) => {
                  const next = Array.from({ length: count }, (_, j) => params[j] ?? "");
                  next[i] = v;
                  onChange({ template_name: selected.name, language: selected.language ?? "", params: next });
                }}
                groups={groups}
                eventPaths={eventPaths}
                placeholder={t("paramPlaceholder")}
                ariaLabel={`{{${i + 1}}}`}
              />
            </div>
          ))}
          {preview ? (
            <p className="rounded-md bg-muted/60 px-2 py-1.5 text-[11px] whitespace-pre-line text-muted-foreground">
              {preview}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

// ── Event trigger config ────────────────────────────────────

interface InboundOption {
  id: string;
  name: string;
  last_payload?: unknown;
}

export function useInboundHooks(): InboundOption[] | null {
  const [hooks, setHooks] = useState<InboundOption[] | null>(null);
  useEffect(() => {
    fetch("/api/integrations/inbound")
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j) => setHooks((j.data ?? []) as InboundOption[]))
      .catch(() => setHooks([]));
  }, []);
  return hooks;
}

const STATUS_OPTIONS: Record<string, string[]> = {
  order_status_changed: ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled", "refunded"],
  payment_status_changed: ["unpaid", "partially_paid", "paid", "refunded"],
  booking_status_changed: ["pending", "confirmed", "completed", "cancelled", "no_show"],
};

/** Extra settings for event triggers; renders nothing for others. */
export function EventTriggerFields({
  trigger,
  config,
  onChange,
  hooks,
}: {
  trigger: string;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  hooks: InboundOption[] | null;
}) {
  const t = useTranslations("Automations.variables");
  const tc = useTranslations("Commerce");
  const selectClass =
    "w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none";

  if (trigger === "webhook_received") {
    return (
      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">{t("whichWebhook")}</label>
        <select
          value={(config.inbound_webhook_id as string) ?? ""}
          onChange={(e) => onChange({ ...config, inbound_webhook_id: e.target.value || null })}
          className={selectClass}
        >
          <option value="">{t("anyWebhook")}</option>
          {hooks === null && config.inbound_webhook_id ? (
            <option value={config.inbound_webhook_id as string}>…</option>
          ) : null}
          {(hooks ?? []).map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </select>
        {hooks && hooks.length === 0 ? (
          <p className="mt-1 text-[11px] text-muted-foreground">{t("noWebhooks")}</p>
        ) : null}
      </div>
    );
  }
  const statuses = STATUS_OPTIONS[trigger];
  if (statuses) {
    const ns = trigger === "payment_status_changed" ? "paymentStatus" : trigger === "booking_status_changed" ? "bookingStatus" : "orderStatus";
    return (
      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">{t("whenStatus")}</label>
        <select
          value={(config.to_status as string) ?? ""}
          onChange={(e) => onChange({ ...config, to_status: e.target.value || null })}
          className={selectClass}
        >
          <option value="">{t("anyStatus")}</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {tc(`${ns}.${s}`)}
            </option>
          ))}
        </select>
      </div>
    );
  }
  return null;
}
