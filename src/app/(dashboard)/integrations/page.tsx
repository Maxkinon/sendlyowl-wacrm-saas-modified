'use client';

import { Suspense, useState, type ComponentType } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  ArrowDownToLine,
  CalendarDays,
  Code2,
  CreditCard,
  FileSpreadsheet,
  Lock,
  ShoppingCart,
  Store,
  Webhook,
  Workflow,
  Zap,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button, buttonVariants } from '@/components/ui/button';
import { ActivityLog, type ActivityFilter } from '@/components/integrations/activity-log';
import { InboundWebhooks } from '@/components/integrations/inbound-webhooks';
import { OutboundWebhooks } from '@/components/integrations/outbound-webhooks';
import { RazorpayDialog, useRazorpayStatus } from '@/components/integrations/razorpay-card';
import { cn } from '@/lib/utils';

const TABS = ['apps', 'webhooks', 'inbound', 'activity'] as const;
type Tab = (typeof TABS)[number];

export default function IntegrationsPage() {
  return (
    <Suspense fallback={null}>
      <IntegrationsInner />
    </Suspense>
  );
}

function IntegrationsInner() {
  const t = useTranslations('Integrations');
  const router = useRouter();
  const searchParams = useSearchParams();
  const { canEditSettings, accountStatus } = useAuth();
  const raw = searchParams.get('tab');
  const tab: Tab = (TABS as readonly string[]).includes(raw ?? '') ? (raw as Tab) : 'apps';
  const [activityFilter, setActivityFilter] = useState<ActivityFilter | null>(null);

  const go = (next: Tab) => router.replace(`/integrations?tab=${next}`, { scroll: false });

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow text-muted-foreground">{t('eyebrow')}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      {accountStatus === 'ready' && !canEditSettings ? (
        <div className="tile flex items-center gap-3 text-sm text-muted-foreground">
          <Lock className="size-4 shrink-0" />
          {t('adminOnly')}
        </div>
      ) : (
        <>
          <div className="flex gap-1 overflow-x-auto border-b border-border">
            {TABS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => go(k)}
                className={cn(
                  '-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors',
                  tab === k
                    ? 'border-primary font-medium text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {t(`tabs.${k}`)}
              </button>
            ))}
          </div>

          {tab === 'apps' ? <AppsGrid onOpen={go} /> : null}
          {tab === 'webhooks' ? (
            <OutboundWebhooks
              onActivity={(endpointId) => {
                setActivityFilter({ endpointId });
                go('activity');
              }}
            />
          ) : null}
          {tab === 'inbound' ? (
            <InboundWebhooks
              onActivity={(inboundId) => {
                setActivityFilter({ inboundId });
                go('activity');
              }}
            />
          ) : null}
          {tab === 'activity' ? (
            <ActivityLog filter={activityFilter} onClearFilter={() => setActivityFilter(null)} />
          ) : null}
        </>
      )}
    </div>
  );
}

interface AppCard {
  id: string;
  icon: ComponentType<{ className?: string }>;
  tint: string;
  status: 'connected' | 'available' | 'viaWebhooks' | 'soon';
  action?: { label: string; onClick?: () => void; href?: string };
}

function AppsGrid({ onOpen }: { onOpen: (tab: Tab) => void }) {
  const t = useTranslations('Integrations');
  const { status: razorpay, reload } = useRazorpayStatus();
  const [rzpOpen, setRzpOpen] = useState(false);

  const cards: AppCard[] = [
    {
      id: 'razorpay',
      icon: CreditCard,
      tint: 'bg-[#2b6cf6]/12 text-[#2b6cf6]',
      status: razorpay?.connected ? 'connected' : 'available',
      action: {
        label: razorpay?.connected ? t('manage') : t('connect'),
        onClick: () => setRzpOpen(true),
      },
    },
    {
      id: 'webhooks',
      icon: Webhook,
      tint: 'bg-primary/12 text-primary',
      status: 'available',
      action: { label: t('setUp'), onClick: () => onOpen('webhooks') },
    },
    {
      id: 'inbound',
      icon: ArrowDownToLine,
      tint: 'bg-primary/12 text-primary',
      status: 'available',
      action: { label: t('setUp'), onClick: () => onOpen('inbound') },
    },
    {
      id: 'api',
      icon: Code2,
      tint: 'bg-muted text-foreground',
      status: 'available',
      action: { label: t('openKeys'), href: '/settings?tab=api' },
    },
    {
      id: 'shopify',
      icon: Store,
      tint: 'bg-[#5e8e3e]/14 text-[#5e8e3e]',
      status: 'viaWebhooks',
      action: { label: t('setUp'), onClick: () => onOpen('inbound') },
    },
    {
      id: 'woocommerce',
      icon: ShoppingCart,
      tint: 'bg-[#7f54b3]/14 text-[#7f54b3]',
      status: 'viaWebhooks',
      action: { label: t('setUp'), onClick: () => onOpen('inbound') },
    },
    {
      id: 'zapier',
      icon: Zap,
      tint: 'bg-[#ff4f00]/12 text-[#ff4f00]',
      status: 'viaWebhooks',
      action: { label: t('setUp'), onClick: () => onOpen('webhooks') },
    },
    {
      id: 'make',
      icon: Workflow,
      tint: 'bg-[#6d00cc]/12 text-[#6d00cc]',
      status: 'viaWebhooks',
      action: { label: t('setUp'), onClick: () => onOpen('webhooks') },
    },
    {
      id: 'sheets',
      icon: FileSpreadsheet,
      tint: 'bg-[#0f9d58]/12 text-[#0f9d58]',
      status: 'viaWebhooks',
      action: { label: t('setUp'), onClick: () => onOpen('webhooks') },
    },
    { id: 'gcal', icon: CalendarDays, tint: 'bg-[#4285f4]/12 text-[#4285f4]', status: 'soon' },
    { id: 'stripe', icon: CreditCard, tint: 'bg-[#635bff]/12 text-[#635bff]', status: 'soon' },
  ];

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => (
          <article key={c.id} className="tile tile-interactive flex flex-col gap-3">
            <div className="flex items-start justify-between gap-3">
              <span className={cn('flex size-10 items-center justify-center rounded-xl', c.tint)}>
                <c.icon className="size-5" />
              </span>
              <span
                className={cn(
                  'eyebrow rounded-md px-1.5 py-0.5',
                  c.status === 'connected' && 'bg-status-good/12 text-status-good',
                  c.status === 'available' && 'bg-muted text-muted-foreground',
                  c.status === 'viaWebhooks' && 'bg-primary/10 text-primary',
                  c.status === 'soon' && 'bg-muted text-muted-foreground/70',
                )}
              >
                {t(`status.${c.status}`)}
              </span>
            </div>
            <div className="flex-1">
              <h3 className="text-sm font-semibold">{t(`apps.${c.id}.name`)}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{t(`apps.${c.id}.body`)}</p>
              {c.id === 'razorpay' && razorpay?.connected ? (
                <p className="num mt-2 text-xs text-muted-foreground">
                  {razorpay.key_id} · {razorpay.mode === 'live' ? t('live') : t('testMode')}
                </p>
              ) : null}
            </div>
            {c.action ? (
              c.action.href ? (
                <Link href={c.action.href} className={buttonVariants({ variant: 'outline', size: 'sm', className: 'self-start' })}>
                  {c.action.label}
                </Link>
              ) : (
                <Button variant="outline" size="sm" className="self-start" onClick={c.action.onClick}>
                  {c.action.label}
                </Button>
              )
            ) : null}
          </article>
        ))}
      </div>
      <RazorpayDialog
        open={rzpOpen}
        onOpenChange={setRzpOpen}
        status={razorpay}
        onChanged={reload}
      />
    </>
  );
}
