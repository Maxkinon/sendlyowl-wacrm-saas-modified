'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CURRENCY_CHOICES,
  ContactSearchSelect,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  ProductSearch,
  formatMoney,
  type ContactRef,
  type OrderRow,
} from './shared';

interface LineDraft {
  key: string;
  product_id: string | null;
  name: string;
  quantity: string;
  unit_price: string;
}

let lineSeq = 0;
const newLine = (partial: Partial<LineDraft> = {}): LineDraft => ({
  key: `l${++lineSeq}`,
  product_id: null,
  name: '',
  quantity: '1',
  unit_price: '',
  ...partial,
});

const num = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

export function OrderFormDialog({
  open,
  onOpenChange,
  order,
  defaultContact,
  conversationId,
  source = 'manual',
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order?: OrderRow | null;
  defaultContact?: ContactRef | null;
  conversationId?: string | null;
  source?: 'manual' | 'inbox';
  onSaved?: (order: OrderRow) => void;
}) {
  const t = useTranslations('Commerce');
  const { defaultCurrency } = useAuth();
  const [contact, setContact] = useState<ContactRef | null>(null);
  const [lines, setLines] = useState<LineDraft[]>([newLine()]);
  const [currency, setCurrency] = useState('USD');
  const [status, setStatus] = useState<string>('pending');
  const [payment, setPayment] = useState<string>('unpaid');
  const [discount, setDiscount] = useState('');
  const [shipping, setShipping] = useState('');
  const [tax, setTax] = useState('');
  const [notes, setNotes] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);

  // Reset the form whenever it opens.
  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    if (order) {
      setContact(order.contact);
      setLines(
        order.items.length
          ? order.items.map((i) =>
              newLine({
                product_id: i.product_id,
                name: i.name,
                quantity: String(i.quantity),
                unit_price: String(i.unit_price),
              }),
            )
          : [newLine()],
      );
      setCurrency(order.currency);
      setStatus(order.status);
      setPayment(order.payment_status);
      setDiscount(order.discount ? String(order.discount) : '');
      setShipping(order.shipping ? String(order.shipping) : '');
      setTax(order.tax ? String(order.tax) : '');
      setNotes(order.notes ?? '');
      setAddress(order.shipping_address?.text ?? '');
    } else {
      setContact(defaultContact ?? null);
      setLines([newLine()]);
      setCurrency(defaultCurrency || 'USD');
      setStatus('pending');
      setPayment('unpaid');
      setDiscount('');
      setShipping('');
      setTax('');
      setNotes('');
      setAddress('');
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, order, defaultContact, defaultCurrency]);

  const subtotal = useMemo(
    () => lines.reduce((s, l) => s + num(l.quantity) * num(l.unit_price), 0),
    [lines],
  );
  const total = Math.max(0, subtotal - num(discount) + num(shipping) + num(tax));

  const updateLine = (key: string, patch: Partial<LineDraft>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  async function save() {
    const items = lines
      .filter((l) => l.name.trim() || l.product_id)
      .map((l) => ({
        product_id: l.product_id,
        name: l.name.trim() || undefined,
        quantity: Math.max(1, Math.round(num(l.quantity)) || 1),
        unit_price: num(l.unit_price),
      }));
    if (items.length === 0) {
      toast.error(t('form.needItem'));
      return;
    }
    setSaving(true);
    const payload: Record<string, unknown> = {
      contact_id: contact?.id ?? null,
      items,
      currency,
      status,
      payment_status: payment,
      discount: num(discount),
      shipping: num(shipping),
      tax: num(tax),
      notes: notes.trim() || null,
      shipping_address: address.trim() ? { text: address.trim() } : null,
    };
    if (!order) {
      payload.source = source;
      if (conversationId) payload.conversation_id = conversationId;
    }
    const res = await fetch(order ? `/api/orders/${order.id}` : '/api/orders', {
      method: order ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      toast.error(json.error ?? t('form.saveFailed'));
      return;
    }
    toast.success(order ? t('form.orderUpdated') : t('form.orderCreated', { number: json.data.order_number }));
    onOpenChange(false);
    onSaved?.(json.data as OrderRow);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {order ? t('form.editOrder', { number: order.order_number }) : t('form.newOrder')}
          </DialogTitle>
          <DialogDescription>{t('form.orderDesc')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t('form.customer')}</Label>
            <ContactSearchSelect value={contact} onChange={setContact} />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>{t('form.items')}</Label>
              <span className="eyebrow text-muted-foreground">{t('form.qtyPrice')}</span>
            </div>
            <ul className="space-y-2">
              {lines.map((l) => (
                <li key={l.key} className="grid grid-cols-[minmax(0,1fr)_4.5rem_6.5rem_auto] items-center gap-2">
                  <Input
                    value={l.name}
                    onChange={(e) => updateLine(l.key, { name: e.target.value, product_id: l.product_id })}
                    placeholder={t('form.itemName')}
                    aria-label={t('form.itemName')}
                  />
                  <Input
                    type="number"
                    min="1"
                    step="1"
                    value={l.quantity}
                    onChange={(e) => updateLine(l.key, { quantity: e.target.value })}
                    aria-label={t('form.quantity')}
                    className="num"
                  />
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={l.unit_price}
                    onChange={(e) => updateLine(l.key, { unit_price: e.target.value })}
                    placeholder="0.00"
                    aria-label={t('form.unitPrice')}
                    className="num"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 text-muted-foreground"
                    onClick={() =>
                      setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : [newLine()]))
                    }
                    aria-label={t('form.removeItem')}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <ProductSearch
                onPick={(p) =>
                  setLines((ls) => {
                    const blank = ls.find((x) => !x.name.trim() && !x.product_id);
                    const line = { product_id: p.id, name: p.name, quantity: '1', unit_price: String(p.price) };
                    return blank
                      ? ls.map((x) => (x.key === blank.key ? { ...x, ...line } : x))
                      : [...ls, newLine(line)];
                  })
                }
              />
              <Button type="button" variant="outline" onClick={() => setLines((ls) => [...ls, newLine()])}>
                <Plus className="size-4" />
                {t('form.customItem')}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1.5">
              <Label>{t('form.currency')}</Label>
              <Select value={currency} onValueChange={(v) => v && setCurrency(v)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set([currency, ...CURRENCY_CHOICES])].map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {(
              [
                ['discount', discount, setDiscount],
                ['shipping', shipping, setShipping],
                ['tax', tax, setTax],
              ] as const
            ).map(([key, value, set]) => (
              <div key={key} className="space-y-1.5">
                <Label>{t(`form.${key}`)}</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={value}
                  onChange={(e) => set(e.target.value)}
                  placeholder="0.00"
                  className="num"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t('form.status')}</Label>
              <Select value={status} onValueChange={(v) => v && setStatus(v)}>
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
            <div className="space-y-1.5">
              <Label>{t('form.payment')}</Label>
              <Select value={payment} onValueChange={(v) => v && setPayment(v)}>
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

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>{t('form.address')}</Label>
              <Textarea
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                rows={2}
                placeholder={t('form.addressPlaceholder')}
              />
            </div>
            <div className="space-y-1.5">
              <Label>{t('form.notes')}</Label>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </div>
          </div>

          <dl className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <dt>{t('form.subtotal')}</dt>
              <dd className="num">{formatMoney(subtotal, currency)}</dd>
            </div>
            <div className="flex justify-between border-t border-border pt-1 font-semibold text-foreground">
              <dt>{t('form.total')}</dt>
              <dd className="num">{formatMoney(total, currency)}</dd>
            </div>
          </dl>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('form.cancel')}
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {order ? t('form.save') : t('form.createOrder')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
