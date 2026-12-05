'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, LifeBuoy, Check } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AdminShell } from '@/components/admin/admin-shell';

interface PlatformTicket {
  id: string;
  subject: string;
  description: string;
  category: string;
  priority: string;
  status: string;
  resolution: string | null;
  created_at: string;
  organizations: { id: string; name: string; plan_id: string | null; status: string } | null;
}

const STATUS_COLOR: Record<string, string> = {
  open: 'bg-blue-500/15 text-blue-300',
  in_progress: 'bg-amber-500/15 text-amber-300',
  resolved: 'bg-green-500/15 text-green-300',
  closed: 'bg-zinc-700 text-zinc-400',
};

const PRIORITY_COLOR: Record<string, string> = {
  low: 'bg-zinc-600/40 text-zinc-400',
  medium: 'bg-blue-500/15 text-blue-300',
  high: 'bg-amber-500/15 text-amber-300',
  urgent: 'bg-red-500/15 text-red-300',
};

export default function AdminSupportPage() {
  const [tickets, setTickets] = useState<PlatformTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [resolving, setResolving] = useState<string | null>(null);
  const [resolution, setResolution] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(
      `/api/admin/support${statusFilter !== 'all' ? `?status=${statusFilter}` : ''}`
    );
    const json = await res.json();
    setTickets(json.data ?? []);
    setLoading(false);
  }, [statusFilter]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function update(ticketId: string, payload: Record<string, unknown>) {
    const res = await fetch('/api/admin/support', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket_id: ticketId, ...payload }),
    });
    if (res.ok) {
      toast.success('Ticket updated');
      load();
    } else {
      const j = await res.json();
      toast.error(j.error ?? 'Failed');
    }
  }

  async function submitResolution(ticketId: string) {
    if (!resolution.trim()) return;
    setResolving(ticketId);
    await update(ticketId, { status: 'resolved', resolution: resolution.trim() });
    setResolution('');
    setResolving(null);
  }

  return (
    <AdminShell>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-zinc-100 flex items-center gap-2">
              <LifeBuoy className="size-6 text-primary" />
              Support Inbox
            </h1>
            <p className="text-sm text-zinc-500 mt-1">
              {tickets.length} platform ticket{tickets.length === 1 ? '' : 's'}
            </p>
          </div>
          <Select value={statusFilter} onValueChange={v => v && setStatusFilter(v)}>
            <SelectTrigger className="w-40 bg-zinc-900 border-zinc-700 text-zinc-300 h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-zinc-900 border-zinc-700">
              {['all', 'open', 'in_progress', 'resolved', 'closed'].map(s => (
                <SelectItem key={s} value={s} className="text-zinc-300 capitalize">{s}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16 text-zinc-500">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : tickets.length === 0 ? (
          <p className="text-center py-16 text-zinc-600">No platform tickets</p>
        ) : (
          <div className="space-y-3">
            {tickets.map(tk => (
              <div
                key={tk.id}
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-100">{tk.subject}</p>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      from <span className="text-zinc-300">{tk.organizations?.name ?? 'Unknown org'}</span>
                      {' · '}{new Date(tk.created_at).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <Badge className={`text-xs ${STATUS_COLOR[tk.status]}`}>{tk.status}</Badge>
                    <Badge className={`text-xs ${PRIORITY_COLOR[tk.priority]}`}>{tk.priority}</Badge>
                    <Badge variant="outline" className="text-xs text-zinc-500">{tk.category}</Badge>
                  </div>
                </div>

                <p className="text-sm text-zinc-400 whitespace-pre-wrap">{tk.description}</p>

                {tk.resolution && (
                  <div className="rounded-md bg-green-950/30 border border-green-800/40 p-2.5 text-sm text-green-200/90">
                    <strong className="text-green-300">Resolution:</strong> {tk.resolution}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {tk.status === 'open' && (
                    <Button
                      size="sm" variant="outline"
                      className="h-7 text-xs border-amber-700 text-amber-400 hover:bg-amber-950/30"
                      onClick={() => update(tk.id, { status: 'in_progress' })}
                    >
                      Start
                    </Button>
                  )}
                  {tk.status !== 'resolved' && tk.status !== 'closed' && (
                    <>
                      <Input
                        value={resolving === tk.id ? resolution : ''}
                        onChange={e => { setResolving(tk.id); setResolution(e.target.value) }}
                        placeholder="Resolution notes…"
                        className="h-7 text-xs flex-1 min-w-48 bg-zinc-800 border-zinc-700 text-zinc-200 placeholder:text-zinc-600"
                      />
                      <Button
                        size="sm"
                        className="h-7 text-xs gap-1"
                        disabled={resolving === tk.id && !resolution.trim()}
                        onClick={() => submitResolution(tk.id)}
                      >
                        {resolving === tk.id ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
                        Resolve
                      </Button>
                    </>
                  )}
                  {tk.status === 'resolved' && (
                    <Button
                      size="sm" variant="outline"
                      className="h-7 text-xs border-zinc-700 text-zinc-400 hover:bg-zinc-800"
                      onClick={() => update(tk.id, { status: 'closed' })}
                    >
                      Close
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </AdminShell>
  );
}
