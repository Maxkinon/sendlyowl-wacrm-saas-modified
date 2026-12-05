'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Images as InstagramIcon,
  Loader2,
  MessageCircle,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { SettingsPanelHead } from './settings-panel-head';

interface ChannelRow {
  id: string;
  channel_type: 'instagram' | 'messenger';
  external_id: string;
  display_name: string | null;
  status: 'connected' | 'disconnected';
  last_webhook_at: string | null;
  created_at: string;
}

interface ConnectResult {
  webhook_url: string;
  verify_token: string;
  setup_instructions: string;
}

const EMPTY_FORM = { external_id: '', access_token: '' };

export function ChannelsPanel() {
  const t = useTranslations('Settings.channels');
  const { canEditSettings } = useAuth();

  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Connect forms — one per type
  const [igForm, setIgForm] = useState({ ...EMPTY_FORM });
  const [msForm, setMsForm] = useState({ ...EMPTY_FORM });
  const [savingIg, setSavingIg] = useState(false);
  const [savingMs, setSavingMs] = useState(false);
  const [showIgToken, setShowIgToken] = useState(false);
  const [showMsToken, setShowMsToken] = useState(false);

  // After connect: webhook details to copy into the Meta App dashboard
  const [connectResult, setConnectResult] = useState<ConnectResult | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch('/api/channels');
    const json = await res.json();
    setChannels(json.data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function connect(
    type: 'instagram' | 'messenger',
    form: { external_id: string; access_token: string },
    setSaving: (v: boolean) => void,
    setForm: (f: { external_id: string; access_token: string }) => void
  ) {
    if (!form.external_id.trim() || !form.access_token.trim()) {
      toast.error(t('fieldsRequired'));
      return;
    }
    setSaving(true);
    const res = await fetch('/api/channels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel_type: type,
        external_id: form.external_id.trim(),
        access_token: form.access_token.trim(),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error ?? t('connectFailed'), { duration: 8000 });
      setSaving(false);
      return;
    }
    toast.success(t('connected'));
    setConnectResult({
      webhook_url: json.webhook_url,
      verify_token: json.verify_token,
      setup_instructions: json.setup_instructions,
    });
    setForm({ ...EMPTY_FORM });
    setSaving(false);
    load();
  }

  async function disconnect(type: 'instagram' | 'messenger') {
    const res = await fetch(`/api/channels?type=${type}`, { method: 'DELETE' });
    if (res.ok) {
      toast.success(t('disconnected'));
      load();
    } else {
      const j = await res.json();
      toast.error(j.error ?? t('disconnectFailed'));
    }
  }

  function copy(text: string, what: string) {
    navigator.clipboard.writeText(text);
    setCopied(what);
    setTimeout(() => setCopied(null), 2000);
  }

  const ig = channels.find(c => c.channel_type === 'instagram');
  const ms = channels.find(c => c.channel_type === 'messenger');

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
      />
      <div className="space-y-6 max-w-3xl">

        {loading && (
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
        )}

        {/* Webhook setup callout after connect */}
        {connectResult && (
          <Alert className="bg-primary/5 border-primary/30">
            <CheckCircle2 className="size-4 text-primary" />
            <AlertDescription className="space-y-2">
              <p className="text-sm font-medium text-foreground">{t('webhookSetupTitle')}</p>
              <p className="text-xs text-muted-foreground">{connectResult.setup_instructions}</p>
              <div className="space-y-1.5 mt-2">
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate text-xs bg-muted rounded px-2 py-1 font-mono">
                    {connectResult.webhook_url}
                  </code>
                  <Button size="sm" variant="outline" className="h-7" onClick={() => copy(connectResult.webhook_url, 'url')}>
                    {copied === 'url' ? <CheckCircle2 className="size-3.5" /> : <Copy className="size-3.5" />}
                  </Button>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate text-xs bg-muted rounded px-2 py-1 font-mono">
                    {connectResult.verify_token}
                  </code>
                  <Button size="sm" variant="outline" className="h-7" onClick={() => copy(connectResult.verify_token, 'token')}>
                    {copied === 'token' ? <CheckCircle2 className="size-3.5" /> : <Copy className="size-3.5" />}
                  </Button>
                </div>
              </div>
            </AlertDescription>
          </Alert>
        )}

        {/* Instagram */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <InstagramIcon className="size-5 text-pink-500" />
              {t('instagramTitle')}
              {ig?.status === 'connected' && (
                <Badge className="bg-green-500/15 text-green-600 dark:text-green-400 border-green-500/30">
                  <CheckCircle2 className="size-3 mr-1" /> {t('statusConnected')}
                </Badge>
              )}
              {ig?.status === 'disconnected' && (
                <Badge variant="destructive"><XCircle className="size-3 mr-1" /> {t('statusDisconnected')}</Badge>
              )}
            </CardTitle>
            <CardDescription>{t('instagramDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {ig?.status === 'connected' ? (
              <div className="flex items-center justify-between rounded-md border border-border p-3">
                <div>
                  <p className="text-sm font-medium">{ig.display_name ?? ig.external_id}</p>
                  <p className="text-xs text-muted-foreground font-mono">{ig.external_id}</p>
                  {ig.last_webhook_at && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {t('lastWebhook', { date: new Date(ig.last_webhook_at).toLocaleString() })}
                    </p>
                  )}
                </div>
                {canEditSettings && (
                  <Button size="sm" variant="outline" onClick={() => disconnect('instagram')}
                    className="text-destructive border-destructive/40 hover:bg-destructive/10">
                    <Trash2 className="size-3.5 mr-1" /> {t('disconnect')}
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>{t('igAccountId')}</Label>
                  <Input
                    value={igForm.external_id}
                    onChange={e => setIgForm(f => ({ ...f, external_id: e.target.value }))}
                    placeholder="17841400000000000"
                    disabled={!canEditSettings}
                  />
                  <p className="text-xs text-muted-foreground">{t('igAccountIdHint')}</p>
                </div>
                <div className="space-y-1.5">
                  <Label>{t('accessToken')}</Label>
                  <div className="relative">
                    <Input
                      type={showIgToken ? 'text' : 'password'}
                      value={igForm.access_token}
                      onChange={e => setIgForm(f => ({ ...f, access_token: e.target.value }))}
                      placeholder={t('accessTokenPlaceholder')}
                      disabled={!canEditSettings}
                      className="pr-10"
                    />
                    <button type="button" onClick={() => setShowIgToken(s => !s)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      {showIgToken ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </div>
                <Button onClick={() => connect('instagram', igForm, setSavingIg, setIgForm)}
                  disabled={savingIg || !canEditSettings}>
                  {savingIg && <Loader2 className="size-4 animate-spin mr-1.5" />}
                  {t('connect')}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Messenger */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageCircle className="size-5 text-blue-500" />
              {t('messengerTitle')}
              {ms?.status === 'connected' && (
                <Badge className="bg-green-500/15 text-green-600 dark:text-green-400 border-green-500/30">
                  <CheckCircle2 className="size-3 mr-1" /> {t('statusConnected')}
                </Badge>
              )}
              {ms?.status === 'disconnected' && (
                <Badge variant="destructive"><XCircle className="size-3 mr-1" /> {t('statusDisconnected')}</Badge>
              )}
            </CardTitle>
            <CardDescription>{t('messengerDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {ms?.status === 'connected' ? (
              <div className="flex items-center justify-between rounded-md border border-border p-3">
                <div>
                  <p className="text-sm font-medium">{ms.display_name ?? ms.external_id}</p>
                  <p className="text-xs text-muted-foreground font-mono">{ms.external_id}</p>
                </div>
                {canEditSettings && (
                  <Button size="sm" variant="outline" onClick={() => disconnect('messenger')}
                    className="text-destructive border-destructive/40 hover:bg-destructive/10">
                    <Trash2 className="size-3.5 mr-1" /> {t('disconnect')}
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>{t('pageId')}</Label>
                  <Input
                    value={msForm.external_id}
                    onChange={e => setMsForm(f => ({ ...f, external_id: e.target.value }))}
                    placeholder="123456789012345"
                    disabled={!canEditSettings}
                  />
                  <p className="text-xs text-muted-foreground">{t('pageIdHint')}</p>
                </div>
                <div className="space-y-1.5">
                  <Label>{t('accessToken')}</Label>
                  <div className="relative">
                    <Input
                      type={showMsToken ? 'text' : 'password'}
                      value={msForm.access_token}
                      onChange={e => setMsForm(f => ({ ...f, access_token: e.target.value }))}
                      placeholder={t('accessTokenPlaceholder')}
                      disabled={!canEditSettings}
                      className="pr-10"
                    />
                    <button type="button" onClick={() => setShowMsToken(s => !s)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                      {showMsToken ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground">{t('tokenHint')}</p>
                </div>
                <Button onClick={() => connect('messenger', msForm, setSavingMs, setMsForm)}
                  disabled={savingMs || !canEditSettings}>
                  {savingMs && <Loader2 className="size-4 animate-spin mr-1.5" />}
                  {t('connect')}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Meta docs link */}
        <p className="text-xs text-muted-foreground flex items-center gap-1.5">
          <ExternalLink className="size-3" />
          <a
            href="https://developers.facebook.com/docs/messenger-platform/instagram"
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-foreground"
          >
            {t('docsLink')}
          </a>
        </p>
      </div>
    </section>
  );
}
