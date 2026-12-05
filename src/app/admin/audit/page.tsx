'use client'

import { useEffect, useState, useCallback } from 'react'
import { AdminShell } from '@/components/admin/admin-shell'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Loader2, ChevronLeft, ChevronRight, Search } from 'lucide-react'

interface AuditRow {
  id: string
  created_at: string
  actor_id: string | null
  actor_type: string
  action: string
  target_type: string | null
  target_id: string | null
  meta: Record<string, unknown> | null
  ip_address: string | null
}

const PAGE_SIZE = 30

const ACTION_COLOR: Record<string, string> = {
  'org.activate':       'bg-green-500/15 text-green-300',
  'org.suspend':        'bg-red-500/15 text-red-300',
  'org.cancel':         'bg-zinc-700 text-zinc-400',
  'impersonate.start':  'bg-amber-500/15 text-amber-300',
  'migration_executed': 'bg-blue-500/15 text-blue-300',
}

export default function AuditLogPage() {
  const [rows, setRows] = useState<AuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [total, setTotal] = useState(0)

  const load = useCallback(async () => {
    setLoading(true)
    // Read through the server route: audit_logs blocks direct reads (RLS)
    const params = new URLSearchParams({
      page: String(page),
      limit: String(PAGE_SIZE),
      ...(search && { q: search }),
    })
    const res = await fetch(`/api/admin/audit?${params}`)
    const json = await res.json().catch(() => ({}))
    setRows(res.ok ? ((json.data as AuditRow[]) ?? []) : [])
    setTotal(res.ok ? (json.count ?? 0) : 0)
    setLoading(false)
  }, [page, search])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
  }, [load])

  const totalPages = Math.ceil(total / PAGE_SIZE)

  return (
    <AdminShell>
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-zinc-100">Audit Log</h1>
          <p className="text-sm text-zinc-500 mt-1">{total.toLocaleString()} entries</p>
        </div>

        <div className="relative max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-zinc-500" />
          <Input
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(0) }}
            placeholder="Filter by action…"
            className="pl-8 bg-zinc-900 border-zinc-700 text-zinc-100 placeholder:text-zinc-600 h-9"
          />
        </div>

        <Card className="bg-zinc-900 border-zinc-800 overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-zinc-500">
              <Loader2 className="size-5 animate-spin" />
            </div>
          ) : rows.length === 0 ? (
            <p className="text-center py-16 text-zinc-600">No audit log entries</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-800">
                    {['Time','Action','Target','Actor','IP'].map(h => (
                      <th key={h} className="px-4 py-3 text-left text-xs font-medium text-zinc-500 uppercase tracking-wider">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/50">
                  {rows.map(row => (
                    <tr key={row.id} className="hover:bg-zinc-800/30">
                      <td className="px-4 py-2.5 text-zinc-500 text-xs whitespace-nowrap">
                        {new Date(row.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge className={`text-xs ${ACTION_COLOR[row.action] ?? 'bg-zinc-700 text-zinc-400'}`}>
                          {row.action}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-zinc-400 text-xs">
                        {row.target_type && <span className="text-zinc-600">{row.target_type}: </span>}
                        <span className="font-mono">{row.target_id?.slice(0, 12) ?? '—'}</span>
                      </td>
                      <td className="px-4 py-2.5 text-zinc-500 text-xs font-mono">
                        {row.actor_id?.slice(0, 12) ?? 'system'}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-600 text-xs">{row.ip_address ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {totalPages > 1 && (
          <div className="flex items-center justify-between text-sm text-zinc-500">
            <span>Page {page + 1} of {totalPages}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(p => p - 1)}
                className="border-zinc-700 text-zinc-400 hover:bg-zinc-800"><ChevronLeft className="size-4" /></Button>
              <Button size="sm" variant="outline" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}
                className="border-zinc-700 text-zinc-400 hover:bg-zinc-800"><ChevronRight className="size-4" /></Button>
            </div>
          </div>
        )}
      </div>
    </AdminShell>
  )
}
