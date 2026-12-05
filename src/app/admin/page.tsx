'use client'

import { useEffect, useState } from 'react'
import { AdminShell } from '@/components/admin/admin-shell'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Building2, MessageSquare, Users, TrendingUp, Loader2 } from 'lucide-react'

interface Stats {
  total_organizations: number
  total_companies: number
  total_messages: number
  active_subscriptions: number
  by_status: Record<string, number>
}

const STATUS_COLOR: Record<string, string> = {
  trial:     'bg-blue-500/20 text-blue-300 border-blue-500/30',
  active:    'bg-green-500/20 text-green-300 border-green-500/30',
  past_due:  'bg-amber-500/20 text-amber-300 border-amber-500/30',
  suspended: 'bg-red-500/20 text-red-300 border-red-500/30',
  cancelled: 'bg-zinc-500/20 text-zinc-400 border-zinc-500/30',
}

export default function AdminDashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetch('/api/admin/stats')
      .then(r => r.json())
      .then(setStats)
      .finally(() => setLoading(false))
  }, [])

  const metrics = [
    { label: 'Total Tenants',       value: stats?.total_organizations ?? '—', icon: Building2,    color: 'text-blue-400' },
    { label: 'Total Companies',     value: stats?.total_companies     ?? '—', icon: Users,        color: 'text-purple-400' },
    { label: 'Messages Sent',       value: stats?.total_messages      ?? '—', icon: MessageSquare, color: 'text-green-400' },
    { label: 'Active Subscriptions',value: stats?.active_subscriptions ?? '—', icon: TrendingUp,   color: 'text-amber-400' },
  ]

  return (
    <AdminShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-zinc-100">Dashboard</h1>
          <p className="text-sm text-zinc-500 mt-1">Platform overview</p>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 text-zinc-500">
            <Loader2 className="size-4 animate-spin" />
            Loading…
          </div>
        ) : (
          <>
            {/* Metric cards */}
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {metrics.map(({ label, value, icon: Icon, color }) => (
                <Card key={label} className="bg-zinc-900 border-zinc-800">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-sm font-medium text-zinc-400">{label}</CardTitle>
                    <Icon className={`size-4 ${color}`} />
                  </CardHeader>
                  <CardContent>
                    <p className="text-2xl font-bold text-zinc-100">
                      {typeof value === 'number' ? value.toLocaleString() : value}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Status breakdown */}
            {stats?.by_status && Object.keys(stats.by_status).length > 0 && (
              <Card className="bg-zinc-900 border-zinc-800">
                <CardHeader>
                  <CardTitle className="text-sm text-zinc-400">Tenant Status Breakdown</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-3">
                  {Object.entries(stats.by_status).map(([status, count]) => (
                    <span
                      key={status}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border ${STATUS_COLOR[status] ?? 'bg-zinc-800 text-zinc-400 border-zinc-700'}`}
                    >
                      {status}
                      <span className="font-bold">{count}</span>
                    </span>
                  ))}
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </AdminShell>
  )
}
