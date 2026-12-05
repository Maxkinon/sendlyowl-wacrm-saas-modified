'use client'

import { AdminShell } from '@/components/admin/admin-shell'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Flag, Info } from 'lucide-react'

// Feature flags are currently env-var driven.
// This page documents them and will gain DB-backed toggle support
// once the feature_flags table is added in a future migration.

const FLAGS = [
  {
    key: 'WHATSAPP_TEMPLATES_DRY_RUN',
    type: 'env',
    description: 'Skip Meta API call when submitting templates. Set to "true" in staging/CI.',
    status: process.env.NEXT_PUBLIC_APP_LOCALE ? 'configured' : 'unknown',
  },
  {
    key: 'BUSINESS_APP_SYNC_SECRET',
    type: 'env',
    description: 'Enables the coexistence Business App sync cron. Unset disables the worker.',
    status: 'env-only',
  },
  {
    key: 'BROADCAST_CRON_SECRET',
    type: 'env',
    description: 'Enables the broadcast queue cron worker. Required for fan-out sends.',
    status: 'env-only',
  },
  {
    key: 'coexistence_mode',
    type: 'db',
    description: 'Per-tenant: enables Coexistence WhatsApp connection mode (migration 066).',
    status: 'available',
  },
  {
    key: 'billing',
    type: 'db',
    description: 'Billing gateway integration (Razorpay + Stripe). Active when keys are set.',
    status: 'available',
  },
]

export default function FlagsPage() {
  return (
    <AdminShell>
      <div className="space-y-5 max-w-3xl">
        <div>
          <h1 className="text-2xl font-bold text-zinc-100">Feature Flags</h1>
          <p className="text-sm text-zinc-500 mt-1">Platform-level feature control</p>
        </div>

        <div className="flex items-start gap-2 p-3 rounded-lg bg-blue-950/30 border border-blue-800/40 text-sm text-blue-300">
          <Info className="size-4 mt-0.5 shrink-0" />
          <p>
            Flags are currently env-var and database-driven. A full DB-backed toggle UI
            will be added with the <code className="bg-blue-900/40 px-1 rounded text-xs">feature_flags</code> migration.
          </p>
        </div>

        <div className="space-y-3">
          {FLAGS.map(flag => (
            <Card key={flag.key} className="bg-zinc-900 border-zinc-800">
              <CardHeader className="pb-2 flex flex-row items-start justify-between">
                <div className="flex items-center gap-2">
                  <Flag className="size-4 text-zinc-500 shrink-0" />
                  <CardTitle className="text-sm font-mono text-zinc-200">{flag.key}</CardTitle>
                </div>
                <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${
                  flag.type === 'env'
                    ? 'bg-purple-500/15 text-purple-300 border-purple-500/30'
                    : 'bg-teal-500/15 text-teal-300 border-teal-500/30'
                }`}>
                  {flag.type === 'env' ? 'env var' : 'db column'}
                </span>
              </CardHeader>
              <CardContent>
                <CardDescription className="text-zinc-500 text-sm">{flag.description}</CardDescription>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </AdminShell>
  )
}
