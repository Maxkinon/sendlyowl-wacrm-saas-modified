'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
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
import { CopyField } from './copy-field';

export interface RazorpayStatus {
  connected: boolean;
  key_id: string | null;
  mode: 'test' | 'live' | null;
  has_webhook_secret: boolean;
  webhook_url: string;
}

export function useRazorpayStatus() {
  const [status, setStatus] = useState<RazorpayStatus | null>(null);
  const load = useCallback(async () => {
    const res = await fetch('/api/integrations/razorpay');
    const json = await res.json().catch(() => ({}));
    if (res.ok) setStatus(json.data as RazorpayStatus);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  return { status, reload: load };
}

export function RazorpayDialog({
  open,
  onOpenChange,
  status,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  status: RazorpayStatus | null;
  onChanged: () => void;
}) {
  const t = useTranslations('Integrations.razorpay');
  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setKeyId(status?.key_id ?? '');
    setKeySecret('');
    setWebhookSecret('');
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [open, status]);

  async function save() {
    setSaving(true);
    const body: Record<string, string> = { key_id: keyId.trim(), key_secret: keySecret.trim() };
    if (webhookSecret.trim()) body.webhook_secret = webhookSecret.trim();
    const res = await fetch('/api/integrations/razorpay', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      toast.error(json.error ?? t('saveFailed'));
      return;
    }
    toast.success(t('connected'));
    onChanged();
  }

  async function disconnect() {
    if (!window.confirm(t('confirmDisconnect'))) return;
    const res = await fetch('/api/integrations/razorpay', { method: 'DELETE' });
    if (!res.ok) {
      toast.error(t('saveFailed'));
      return;
    }
    toast.success(t('disconnected'));
    onChanged();
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t('keyId')}</Label>
            <Input value={keyId} onChange={(e) => setKeyId(e.target.value)} placeholder="rzp_live_…" className="num" />
          </div>
          <div className="space-y-1.5">
            <Label>{t('keySecret')}</Label>
            <Input
              type="password"
              value={keySecret}
              onChange={(e) => setKeySecret(e.target.value)}
              placeholder={status?.connected ? t('keepSecret') : ''}
              autoComplete="off"
              className="num"
            />
          </div>
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="text-sm font-medium">{t('webhookTitle')}</p>
            <p className="text-xs text-muted-foreground">{t('webhookSteps')}</p>
            {status?.webhook_url ? <CopyField value={status.webhook_url} /> : null}
            <div className="space-y-1.5">
              <Label>{t('webhookSecret')}</Label>
              <Input
                type="password"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder={status?.has_webhook_secret ? t('keepSecret') : ''}
                autoComplete="off"
                className="num"
              />
            </div>
          </div>
        </div>
        <DialogFooter className="sm:justify-between">
          {status?.connected ? (
            <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={disconnect}>
              {t('disconnect')}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button onClick={save} disabled={saving || !keyId.trim() || (!status?.connected && !keySecret.trim())}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {status?.connected ? t('save') : t('connect')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
