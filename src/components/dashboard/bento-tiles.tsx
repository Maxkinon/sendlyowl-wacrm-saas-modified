'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import {
  aiReplyShare,
  compare,
  messagesHandled,
  seriesValues,
  type ChannelKind,
  type DashboardExtras,
  type DashboardOverview,
} from '@/lib/dashboard/overview'
import { cn } from '@/lib/utils'
import { DeltaBadge } from './kpi-tile'
import { Skeleton } from './skeleton'
import { Sparkline } from './sparkline'

const CHANNELS: ChannelKind[] = ['whatsapp', 'instagram', 'messenger']

const CHANNEL_BAR: Record<ChannelKind, string> = {
  whatsapp: 'bg-channel-whatsapp',
  instagram: 'bg-channel-instagram',
  messenger: 'bg-channel-messenger',
}

/** Bento tile shell: eyebrow label, optional action link, body. */
export function BentoTile({
  label,
  meta,
  href,
  hrefLabel,
  className,
  children,
}: {
  label: string
  meta?: ReactNode
  href?: string
  hrefLabel?: string
  className?: string
  children: ReactNode
}) {
  return (
    <section className={cn('tile flex flex-col gap-4', className)}>
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="eyebrow truncate text-muted-foreground">{label}</h3>
          {meta ? <span className="truncate text-xs text-muted-foreground/80">{meta}</span> : null}
        </div>
        {href && hrefLabel ? (
          <Link
            href={href}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-md text-xs font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {hrefLabel}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        ) : null}
      </header>
      {children}
    </section>
  )
}

function Stat({
  label,
  value,
  footer,
}: {
  label: string
  value: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="min-w-0">
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      <p className="num mt-1 text-3xl leading-none font-semibold text-foreground">{value}</p>
      {footer ? <div className="mt-2">{footer}</div> : null}
    </div>
  )
}

function StatSkeleton() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-8 w-16" />
      <Skeleton className="h-4 w-20" />
    </div>
  )
}

export function AnalyticsTile({
  data,
  className,
}: {
  data: DashboardOverview | null
  className?: string
}) {
  const t = useTranslations('Dashboard.overview.analytics')
  const tk = useTranslations('Dashboard.overview.kpi')
  const format = useFormatter()

  if (!data) {
    return (
      <BentoTile label={t('title')} className={className}>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
          <StatSkeleton />
          <StatSkeleton />
          <StatSkeleton />
        </div>
        <Skeleton className="h-9 w-full" />
      </BentoTile>
    )
  }

  const { kpis, replies, volume, days } = data
  const avgDaily = kpis.newConversations / days
  const avgDailyPrevious = kpis.newConversationsPrevious / days
  const aiShare = aiReplyShare(replies)

  return (
    <BentoTile label={t('title')} meta={tk(`vsPrevious.${days}`)} className={className}>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <Stat
          label={t('avgDaily')}
          value={format.number(avgDaily, { maximumFractionDigits: 1 })}
          footer={<DeltaBadge change={compare(avgDaily, avgDailyPrevious)} />}
        />
        <Stat
          label={t('messagesHandled')}
          value={format.number(messagesHandled(volume.series))}
          footer={
            <span className="num text-xs text-muted-foreground">
              {t('inOut', {
                incoming: format.number(volume.series.reduce((s, p) => s + p.incoming, 0)),
                outgoing: format.number(volume.series.reduce((s, p) => s + p.outgoing, 0)),
              })}
            </span>
          }
        />
        <Stat
          label={t('aiShare')}
          value={
            aiShare == null
              ? tk('none')
              : format.number(aiShare, { style: 'percent', maximumFractionDigits: 0 })
          }
          footer={
            <span className="num text-xs text-muted-foreground">
              {t('aiReplies', { count: replies.ai.replies })}
            </span>
          }
        />
      </div>
      <div className="mt-auto">
        <p className="eyebrow mb-1 text-muted-foreground/80">{t('incomingTrend')}</p>
        <Sparkline values={seriesValues(volume.series, 'incoming')} className="h-24" />
      </div>
    </BentoTile>
  )
}

export function TicketsTile({
  extras,
  className,
}: {
  extras: DashboardExtras | null
  className?: string
}) {
  const t = useTranslations('Dashboard.overview.tickets')
  const format = useFormatter()

  if (!extras) {
    return (
      <BentoTile label={t('title')} className={className}>
        <StatSkeleton />
        <Skeleton className="h-20 w-full" />
      </BentoTile>
    )
  }

  const k = extras.tickets
  const active = k.open + k.pending
  const rows = [
    { key: 'pending', value: k.pending },
    { key: 'unassigned', value: k.unassigned, warn: k.unassigned > 0 },
    { key: 'newInPeriod', value: k.newInPeriod },
    { key: 'resolvedInPeriod', value: k.resolvedInPeriod },
  ] as const

  return (
    <BentoTile label={t('title')} href="/tickets" hrefLabel={t('viewAll')} className={className}>
      <Stat label={t('active')} value={format.number(active)} />
      <div
        className="flex h-1.5 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={t('split', { open: k.open, pending: k.pending })}
      >
        {active > 0 ? (
          <>
            <div className="bg-primary" style={{ width: `${(k.open / active) * 100}%` }} />
            <div className="bg-primary/35" style={{ width: `${(k.pending / active) * 100}%` }} />
          </>
        ) : null}
      </div>
      <dl className="divide-y divide-border text-sm">
        {rows.map((r) => (
          <div key={r.key} className="flex items-center justify-between py-1.5">
            <dt className="text-muted-foreground">{t(r.key)}</dt>
            <dd
              className={cn(
                'num font-medium',
                'warn' in r && r.warn ? 'text-status-warning' : 'text-foreground',
              )}
            >
              {format.number(r.value)}
            </dd>
          </div>
        ))}
      </dl>
    </BentoTile>
  )
}

export function TrafficTile({
  extras,
  className,
}: {
  extras: DashboardExtras | null
  className?: string
}) {
  const t = useTranslations('Dashboard.overview.traffic')
  const format = useFormatter()

  if (!extras) {
    return (
      <BentoTile label={t('title')} className={className}>
        <StatSkeleton />
        <Skeleton className="h-24 w-full" />
      </BentoTile>
    )
  }

  const byChannel = new Map(extras.channels.map((c) => [c.channel, c]))
  const total = extras.channels.reduce((s, c) => s + c.conversations, 0)

  return (
    <BentoTile label={t('title')} href="/settings?tab=channels" hrefLabel={t('manage')} className={className}>
      <Stat
        label={t('chatsToday')}
        value={format.number(extras.chatsToday.total)}
        footer={
          <span className="num text-xs text-muted-foreground">
            {t('inPeriod', { count: total })}
          </span>
        }
      />
      <ul className="space-y-3">
        {CHANNELS.map((ch) => {
          const row = byChannel.get(ch)
          const count = row?.conversations ?? 0
          const share = total ? count / total : 0
          return (
            <li key={ch}>
              <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-2 text-foreground">
                  <span className={cn('size-2 rounded-full', CHANNEL_BAR[ch])} aria-hidden />
                  {t(`channels.${ch}`)}
                </span>
                <span className="num text-xs text-muted-foreground">
                  {format.number(count)}
                  <span className="ml-2 inline-block w-9 text-right">
                    {format.number(share, { style: 'percent', maximumFractionDigits: 0 })}
                  </span>
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn('h-full rounded-full', CHANNEL_BAR[ch])}
                  style={{ width: `${share * 100}%` }}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </BentoTile>
  )
}
