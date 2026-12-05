'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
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
  BOOKING_STATUSES,
  CURRENCY_CHOICES,
  ContactSearchSelect,
  type BookingRow,
  type ContactRef,
} from './shared';

const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240];

/** "2026-11-21T14:30" in the browser's time zone. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function nextSlot(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  return toLocalInput(d.toISOString());
}

export function BookingFormDialog({
  open,
  onOpenChange,
  booking,
  defaultContact,
  defaultStart,
  conversationId,
  source = 'manual',
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  booking?: BookingRow | null;
  defaultContact?: ContactRef | null;
  defaultStart?: Date | null;
  conversationId?: string | null;
  source?: 'manual' | 'inbox';
  onSaved?: (booking: BookingRow) => void;
}) {
  const t = useTranslations('Commerce');
  const { defaultCurrency } = useAuth();
  const [contact, setContact] = useState<ContactRef | null>(null);
  const [service, setService] = useState('');
  const [start, setStart] = useState('');
  const [duration, setDuration] = useState('60');
  const [status, setStatus] = useState('confirmed');
  const [location, setLocation] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    if (booking) {
      setContact(booking.contact);
      setService(booking.service_name);
      setStart(toLocalInput(booking.starts_at));
      const mins = Math.round(
        (new Date(booking.ends_at).getTime() - new Date(booking.starts_at).getTime()) / 60_000,
      );
      setDuration(String(mins));
      setStatus(booking.status);
      setLocation(booking.location ?? '');
      setPrice(booking.price != null ? String(booking.price) : '');
      setCurrency(booking.currency);
      setNotes(booking.notes ?? '');
    } else {
      setContact(defaultContact ?? null);
      setService('');
      setStart(defaultStart ? toLocalInput(defaultStart.toISOString()) : nextSlot());
      setDuration('60');
      setStatus('confirmed');
      setLocation('');
      setPrice('');
      setCurrency(defaultCurrency || 'USD');
      setNotes('');
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, booking, defaultContact, defaultStart, defaultCurrency]);

  async function save() {
    if (!service.trim()) {
      toast.error(t('form.serviceRequired'));
      return;
    }
    const startDate = new Date(start);
    if (Number.isNaN(startDate.getTime())) {
      toast.error(t('form.startRequired'));
      return;
    }
    setSaving(true);
    const mins = Math.max(5, Number(duration) || 60);
    const payload: Record<string, unknown> = {
      contact_id: contact?.id ?? null,
      service_name: service.trim(),
      starts_at: startDate.toISOString(),
      ends_at: new Date(startDate.getTime() + mins * 60_000).toISOString(),
      status,
      location: location.trim() || null,
      notes: notes.trim() || null,
      price: price.trim() ? Number(price) : null,
      currency,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    if (!booking) {
      payload.source = source;
      if (conversationId) payload.conversation_id = conversationId;
    }
    const res = await fetch(booking ? `/api/bookings/${booking.id}` : '/api/bookings', {
      method: booking ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      toast.error(json.error ?? t('form.saveFailed'));
      return;
    }
    toast.success(booking ? t('form.bookingUpdated') : t('form.bookingCreated'));
    onOpenChange(false);
    onSaved?.(json.data as BookingRow);
  }

  const durationOptions = [...new Set([Number(duration) || 60, ...DURATIONS])].sort((a, b) => a - b);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{booking ? t('form.editBooking') : t('form.newBooking')}</DialogTitle>
          <DialogDescription>{t('form.bookingDesc')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t('form.customer')}</Label>
            <ContactSearchSelect value={contact} onChange={setContact} />
          </div>
          <div className="space-y-1.5">
            <Label>{t('form.service')}</Label>
            <Input
              value={service}
              onChange={(e) => setService(e.target.value)}
              placeholder={t('form.servicePlaceholder')}
            />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3">
            <div className="space-y-1.5">
              <Label>{t('form.start')}</Label>
              <Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>{t('form.duration')}</Label>
              <Select value={duration} onValueChange={(v) => v && setDuration(v)}>
                <SelectTrigger className="w-full">
                  <SelectValue>{(v: string) => t('form.minutes', { count: Number(v) })}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {durationOptions.map((m) => (
                    <SelectItem key={m} value={String(m)}>
                      {t('form.minutes', { count: m })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>{t('form.status')}</Label>
              <Select value={status} onValueChange={(v) => v && setStatus(v)}>
                <SelectTrigger className="w-full">
                  <SelectValue>{(v: string) => t(`bookingStatus.${v}`)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {BOOKING_STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`bookingStatus.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t('form.location')}</Label>
              <Input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder={t('form.locationPlaceholder')}
              />
            </div>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
            <div className="space-y-1.5">
              <Label>{t('form.price')}</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder={t('form.optional')}
                className="num"
              />
            </div>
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
          </div>
          <div className="space-y-1.5">
            <Label>{t('form.notes')}</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('form.cancel')}
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {booking ? t('form.save') : t('form.createBooking')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
