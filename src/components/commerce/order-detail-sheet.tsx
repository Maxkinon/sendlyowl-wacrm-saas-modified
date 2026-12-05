'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Copy, CreditCard, ExternalLink, Loader2, MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  StatusChip,
  contactLabel,
  formatMoney,
  type OrderRow,
} from './shared';

export function OrderDetailSheet({
  order,
  onOpenChange,
  onChanged,
  onEdit,
  onDeleted,
}: {
  order: OrderRow | null;
  onOpenChange: (open: boolean) => void;
  onChanged: (order: OrderRow) => void;
  onEdit: (order: OrderRow) => void;
  onDeleted: (id: string) => void;
}) {
  const t = useTranslations('Commerce');
  const format = useFormatter();
  const { canEditSettings, canSendMessages: canWrite } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);

  async function patch(fields: Record<string, unknown>, key: string) {
    if (!order) return;
    setBusy(key);
    const res = await fetch(`/api/orders/${order.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fields),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      toast.error(json.error ?? t('form.saveFailed'));
      return;
    }
    onChanged(json.data as OrderRow);
  }

  async function paymentLink() {
    if (!order) return;
    setBusy('link');
    const res = await fetch(`/api/orders/${order.id}/payment-link`, { method: 'POST' });
    const json = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      toast.error(json.error ?? t('detail.linkFailed'));
      return;
    }
    await navigator.clipboard?.writeText(json.data.url).catch(() => undefined);
    toast.success(t('detail.linkCreated'));
    if (json.data.order) onChanged(json.data.order as OrderRow);
  }

  async function remove() {
    if (!order || !window.confirm(t('detail.confirmDelete', { number: order.order_number }))) return;
    setBusy('delete');
    const res = await fetch(`/api/orders/${order.id}`, { method: 'DELETE' });
    setBusy(null);
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      toast.error(json.error ?? t('form.saveFailed'));
      return;
    }
    toast.success(t('detail.deleted'));
    onDeleted(order.id);
  }

  return (
    <Sheet open={!!order} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {order ? (
          <>
            <SheetHeader>
              <p className="eyebrow text-muted-foreground">
                {format.dateTime(new Date(order.created_at), { dateStyle: 'medium', timeStyle: 'short' })}
                {' · '}
                {t(`source.${order.source}`)}
              </p>
              <SheetTitle className="num text-xl">{order.order_number}</SheetTitle>
              <SheetDescription>{contactLabel(order.contact, t('form.noContact'))}</SheetDescription>
            </SheetHeader>

            <div className="space-y-5 px-4 pb-6">
              <div className="flex flex-wrap gap-1.5">
                <StatusChip kind="order" value={order.status} />
                <StatusChip kind="payment" value={order.payment_status} />
              </div>

              {canWrite ? (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <p className="eyebrow text-muted-foreground">{t('form.status')}</p>
                    <Select
                      value={order.status}
                      onValueChange={(v) => v && v !== order.status && patch({ status: v }, 'status')}
                      disabled={busy !== null}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue>{(v: string) => t(`orderStatus.${v}`)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {ORDER_STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {t(`orderStatus.${s}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <p className="eyebrow text-muted-foreground">{t('form.payment')}</p>
                    <Select
                      value={order.payment_status}
                      onValueChange={(v) =>
                        v && v !== order.payment_status && patch({ payment_status: v }, 'payment')
                      }
                      disabled={busy !== null}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue>{(v: string) => t(`paymentStatus.${v}`)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {PAYMENT_STATUSES.map((s) => (
                          <SelectItem key={s} value={s}>
                            {t(`paymentStatus.${s}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              ) : null}

              <section className="space-y-2">
                <p className="eyebrow text-muted-foreground">{t('form.items')}</p>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {order.items.map((i) => (
                    <li key={i.id ?? i.name} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">{i.name}</p>
                        <p className="num text-xs text-muted-foreground">
                          {i.quantity} × {formatMoney(i.unit_price, order.currency)}
                          {i.sku ? ` · ${i.sku}` : ''}
                        </p>
                      </div>
                      <span className="num shrink-0 font-medium">
                        {formatMoney(i.line_total ?? i.quantity * i.unit_price, order.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
                <dl className="space-y-1 text-sm">
                  {(
                    [
                      ['subtotal', order.subtotal, 1],
                      ['discount', order.discount, -1],
                      ['shipping', order.shipping, 1],
                      ['tax', order.tax, 1],
                    ] as const
                  )
                    .filter(([key, v]) => key === 'subtotal' || Number(v) > 0)
                    .map(([key, v, sign]) => (
                      <div key={key} className="flex justify-between text-muted-foreground">
                        <dt>{t(`form.${key}`)}</dt>
                        <dd className="num">
                          {sign < 0 ? '−' : ''}
                          {formatMoney(v, order.currency)}
                        </dd>
                      </div>
                    ))}
                  <div className="flex justify-between border-t border-border pt-1 text-base font-semibold">
                    <dt>{t('form.total')}</dt>
                    <dd className="num">{formatMoney(order.total, order.currency)}</dd>
                  </div>
                </dl>
              </section>

              <section className="space-y-2">
                <p className="eyebrow text-muted-foreground">{t('detail.payment')}</p>
                {order.payment_link_url ? (
                  <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                    <span className="num min-w-0 flex-1 truncate text-muted-foreground">{order.payment_link_url}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      onClick={() =>
                        navigator.clipboard
                          ?.writeText(order.payment_link_url!)
                          .then(() => toast.success(t('detail.copied')))
                      }
                      aria-label={t('detail.copyLink')}
                    >
                      <Copy className="size-3.5" />
                    </Button>
                    <a
                      href={order.payment_link_url}
                      target="_blank"
                      rel="noreferrer"
                      className={buttonVariants({ variant: 'ghost', size: 'icon', className: 'size-7' })}
                      aria-label={t('detail.openLink')}
                    >
                      <ExternalLink className="size-3.5" />
                    </a>
                  </div>
                ) : null}
                {canWrite &&
                order.payment_status !== 'paid' &&
                order.status !== 'cancelled' &&
                order.status !== 'refunded' ? (
                  <Button variant="outline" size="sm" onClick={paymentLink} disabled={busy !== null}>
                    {busy === 'link' ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
                    {order.payment_link_url ? t('detail.newLink') : t('detail.createLink')}
                  </Button>
                ) : null}
                {order.payment_method ? (
                  <p className="text-xs text-muted-foreground">
                    {t('detail.method', { method: order.payment_method })}
                  </p>
                ) : null}
              </section>

              {order.shipping_address?.text || order.notes ? (
                <section className="space-y-2 text-sm">
                  {order.shipping_address?.text ? (
                    <div>
                      <p className="eyebrow text-muted-foreground">{t('form.address')}</p>
                      <p className="whitespace-pre-line">{order.shipping_address.text}</p>
                    </div>
                  ) : null}
                  {order.notes ? (
                    <div>
                      <p className="eyebrow text-muted-foreground">{t('form.notes')}</p>
                      <p className="whitespace-pre-line">{order.notes}</p>
                    </div>
                  ) : null}
                </section>
              ) : null}

              <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                {canWrite ? (
                  <Button variant="outline" size="sm" onClick={() => onEdit(order)}>
                    <Pencil className="size-4" />
                    {t('detail.edit')}
                  </Button>
                ) : null}
                {order.conversation_id ? (
                  <Link
                    href={`/inbox?c=${order.conversation_id}`}
                    className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
                  >
                    <MessageSquare className="size-4" />
                    {t('detail.openChat')}
                  </Link>
                ) : null}
                {canEditSettings ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto text-destructive hover:text-destructive"
                    onClick={remove}
                    disabled={busy !== null}
                  >
                    <Trash2 className="size-4" />
                    {t('detail.delete')}
                  </Button>
                ) : null}
              </div>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
