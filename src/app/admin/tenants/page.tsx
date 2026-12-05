'use client'

import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import { AdminShell } from '@/components/admin/admin-shell'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Loader2, Search, ChevronRight, ChevronLeft } from 'lucide-react'
import { toast } from 'sonner'

interface Org {
  id: string
  name: string
  status: string
  plan_id: string | null
  trial_ends_at: string | null
  max_companies: number
  created_at: string
  accounts: { id: string }[]
  subscriptions: { status: string; plan_id: string }[]
}

const STATUS_COLOR: Record<string, string> = {
  trial:     'bg-blue-500/15 text-blue-300 border-blue-500/30',
  active:    'bg-green-500/15 text-green-300 border-green-500/30',
  past_due:  'bg-amber-500/15 text-amber-300 border-amber-500/30',
  suspended: 'bg-red-500/15 text-red-300 border-red-500/30',
  cancelled: 'bg-zinc-700 text-zinc-400 border-zinc-600',
}

const PAGE_SIZE = 20

export default function TenantsPage() {
  const [orgs, setOrgs] = useState<Org[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams({
      page: String(page),
      limit: String(PAGE_SIZE),
      ...(search && { q: search }),
      ...(status !== 'all' && { status }),
    })
    const res = await fetch(`/api/admin/tenants?${params}`)
    const json = await res.json()
    setOrgs(json.data ?? [])
    setTotal(json.count ?? 0)
    setLoading(false)
  }, [page, search, status])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
  }, [load])

  async function act(orgId: string, action: string) {
    setActing(orgId)
    const res = await fetch('/api/admin/tenants', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ org_id: orgId, action }),
    })
    if (res.ok) { toast.success(`Action "${action}" applied`); load() }
    else { const j = await res.json(); toast.error(j.error ?? 'Failed') }
    setActing(null)
  }

  async function impersonate(orgId: string) {
    setActing(orgId)
    const res = await fetch('/api/admin/impersonate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ org_id: orgId }),
    })
    if (res.ok) { toast.success('Impersonation started'); window.open('/dashboard', '_blank') }
    else { const j = await res.json(); toast.error(j.error ?? 'Failed') }
    setActing(null)
  }

  const totalPages = Math.ceil(total / PAGE_SIZE)

  return (
    <AdminShell>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-zinc-100">Tenants</h1>
            <p className="text-sm text-zinc-500 mt-1">{total.toLocaleString()} organizations</p>
          </div>
        </div>

        {/* Filters */}
        <div className="flex gap-3">
          <div className="relative flex-1 max-w-xs">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-zinc-500" />
            <Input
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(0) }}
              placeholder="Search by name…"
              className="pl-8 bg-zinc-900 border-zinc-700 text-zinc-100 placeholder:text-zinc-600 h-9"
            />
          </div>
          <Select value={status} onValueChange={v => { if (v) { setStatus(v); setPage(0) } }}>
            <SelectTrigger className="w-36 bg-zinc-900 border-zinc-700 text-zinc-300 h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-zinc-900 border-zinc-700">
              {['all','trial','active','past_due','suspended','cancelled'].map(s => (
                <SelectItem key={s} value={s} className="text-zinc-300">{s}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Table */}
        <Card className="bg-zinc-900 border-zinc-800 overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-zinc-500">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : orgs.length === 0 ? (
            <p className="text-center py-16 text-zinc-600">No tenants found</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-800">
                    {['Name','Status','Plan','Companies','Created','Actions'].map(h => (
                      <th key={h} className="px-4 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/50">
                  {orgs.map(org => (
                    <tr key={org.id} className="hover:bg-zinc-800/30 transition-colors">
                      <td className="px-4 py-3">
                        <Link href={`/admin/tenants/${org.id}`} className="text-zinc-100 font-medium hover:text-primary transition-colors">
                          {org.name}
                        </Link>
                        <p className="text-xs text-zinc-600 font-mono mt-0.5">{org.id.slice(0, 8)}…</p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={`text-xs border ${STATUS_COLOR[org.status] ?? 'bg-zinc-700 text-zinc-400'}`}>
                          {org.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-zinc-400">{org.plan_id ?? '—'}</td>
                      <td className="px-4 py-3 text-zinc-300">{org.accounts?.length ?? 0} / {org.max_companies}</td>
                      <td className="px-4 py-3 text-zinc-500 text-xs">{new Date(org.created_at).toLocaleDateString()}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          {org.status !== 'active' && (
                            <Button size="sm" variant="outline" disabled={acting === org.id}
                              onClick={() => act(org.id, 'activate')}
                              className="h-7 text-xs border-zinc-700 text-zinc-300 hover:bg-zinc-800">
                              Activate
                            </Button>
                          )}
                          {org.status === 'active' && (
                            <Button size="sm" variant="outline" disabled={acting === org.id}
                              onClick={() => act(org.id, 'suspend')}
                              className="h-7 text-xs border-red-800 text-red-400 hover:bg-red-950/30">
                              Suspend
                            </Button>
                          )}
                          <Button size="sm" variant="outline" disabled={acting === org.id}
                            onClick={() => impersonate(org.id)}
                            className="h-7 text-xs border-amber-700 text-amber-400 hover:bg-amber-950/30">
                            {acting === org.id ? <Loader2 className="size-3 animate-spin" /> : 'View'}
                          </Button>
                          <Link href={`/admin/tenants/${org.id}`}>
                            <Button size="sm" variant="ghost"
                              className="h-7 w-7 p-0 text-zinc-500 hover:text-zinc-100">
                              <ChevronRight className="size-4" />
                            </Button>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between text-sm text-zinc-500">
            <span>Page {page + 1} of {totalPages}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page === 0}
                onClick={() => setPage(p => p - 1)}
                className="border-zinc-700 text-zinc-400 hover:bg-zinc-800">
                <ChevronLeft className="size-4" />
              </Button>
              <Button size="sm" variant="outline" disabled={page >= totalPages - 1}
                onClick={() => setPage(p => p + 1)}
                className="border-zinc-700 text-zinc-400 hover:bg-zinc-800">
                <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </AdminShell>
  )
}
