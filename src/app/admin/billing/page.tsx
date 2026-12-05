'use client'

import { useEffect, useState } from 'react'
import { AdminShell } from '@/components/admin/admin-shell'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Loader2 } from 'lucide-react'

interface Sub {
  id: string
  organization_id: string
  plan_id: string
  status: string
  gateway: string
  current_period_end: string | null
  created_at: string
  organizations: { name: string } | null
}

const STATUS_COLOR: Record<string, string> = {
  active:    'bg-green-500/15 text-green-300',
  trialing:  'bg-blue-500/15 text-blue-300',
  past_due:  'bg-amber-500/15 text-amber-300',
  cancelled: 'bg-zinc-700 text-zinc-400',
}

export default function BillingPage() {
  const [subs, setSubs] = useState<Sub[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // Read through the server route: subscriptions RLS limits rows to
    // the caller's own organization.
    fetch('/api/admin/billing')
      .then(r => r.json())
      .then(json => setSubs((json.data as Sub[]) ?? []))
      .catch(() => setSubs([]))
      .finally(() => setLoading(false))
  }, [])

  const active = subs.filter(s => s.status === 'active').length

  return (
    <AdminShell>
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-zinc-100">Billing</h1>
          <p className="text-sm text-zinc-500 mt-1">Subscription overview</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: 'Total Subscriptions', value: subs.length },
            { label: 'Active',              value: active },
            { label: 'Past Due',            value: subs.filter(s => s.status === 'past_due').length },
          ].map(({ label, value }) => (
            <Card key={label} className="bg-zinc-900 border-zinc-800">
              <CardHeader className="pb-1"><CardTitle className="text-xs text-zinc-500">{label}</CardTitle></CardHeader>
              <CardContent><p className="text-2xl font-bold text-zinc-100">{value}</p></CardContent>
            </Card>
          ))}
        </div>

        <Card className="bg-zinc-900 border-zinc-800 overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-zinc-500"><Loader2 className="size-5 animate-spin" /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-800">
                    {['Organization','Plan','Status','Gateway','Renews','Created'].map(h => (
                      <th key={h} className="px-4 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/50">
                  {subs.map(sub => (
                    <tr key={sub.id} className="hover:bg-zinc-800/30">
                      <td className="px-4 py-2.5 text-zinc-200">{sub.organizations?.name ?? sub.organization_id.slice(0, 8)}</td>
                      <td className="px-4 py-2.5 text-zinc-400">{sub.plan_id}</td>
                      <td className="px-4 py-2.5">
                        <Badge className={`text-xs ${STATUS_COLOR[sub.status] ?? 'bg-zinc-700 text-zinc-400'}`}>{sub.status}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-zinc-500 capitalize">{sub.gateway}</td>
                      <td className="px-4 py-2.5 text-zinc-500 text-xs">
                        {sub.current_period_end ? new Date(sub.current_period_end).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-500 text-xs">{new Date(sub.created_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </AdminShell>
  )
}
