'use client';

import { PageEyebrow } from "@/components/layout/page-eyebrow";
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clock,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  Ticket,
  User,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface TicketRow {
  id: string;
  subject: string;
  description: string | null;
  category: string;
  priority: string;
  status: string;
  assignee_id: string | null;
  created_at: string;
  contact: { id: string; name: string; phone: string } | null;
  messages?: TicketMessage[];
}

interface TicketMessage {
  id: string;
  body: string;
  is_internal: boolean;
  created_at: string;
  author_id: string | null;
}

const PAGE_SIZE = 20;

const STATUS_STYLE: Record<string, string> = {
  open: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
  pending: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  resolved: 'bg-green-500/15 text-green-700 dark:text-green-300 border-green-500/30',
  closed: 'bg-muted text-muted-foreground border-border',
};

const PRIORITY_STYLE: Record<string, string> = {
  low: 'bg-muted text-muted-foreground',
  medium: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  high: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  urgent: 'bg-red-500/15 text-red-700 dark:text-red-300',
};

export default function TicketsPage() {
  const t = useTranslations('Tickets');
  const { canEditSettings } = useAuth();
  const supabase = createClient();

  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    subject: '',
    description: '',
    category: 'general',
    priority: 'medium',
  });

  // Detail view state
  const [selected, setSelected] = useState<TicketRow | null>(null);
  const [replyText, setReplyText] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [replying, setReplying] = useState(false);

  const fetchSeq = useRef(0);

  const fetchTickets = useCallback(async () => {
    const seq = ++fetchSeq.current;
    setLoading(true);

    let query = supabase
      .from('tickets')
      .select('*, contact:contacts(id, name, phone)', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

    if (statusFilter !== 'all') query = query.eq('status', statusFilter);
    if (search.trim()) query = query.ilike('subject', `%${search.trim()}%`);

    const { data, count } = await query;
    if (seq !== fetchSeq.current) return;

    setTickets((data as TicketRow[]) ?? []);
    setTotalCount(count ?? 0);
    setLoading(false);
  }, [supabase, page, search, statusFilter]);

  useEffect(() => {
    // Fetch-on-change, same pattern as the contacts page.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchTickets();
  }, [fetchTickets]);

  async function openDetail(ticket: TicketRow) {
    // Load full ticket with messages
    const { data } = await supabase
      .from('tickets')
      .select('*, contact:contacts(id, name, phone), messages:ticket_messages(*)')
      .eq('id', ticket.id)
      .maybeSingle();
    setSelected(data as TicketRow);
  }

  async function handleCreate() {
    if (!form.subject.trim()) {
      toast.error(t('subjectRequired'));
      return;
    }
    setSaving(true);
    const res = await fetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error ?? t('createFailed'));
      setSaving(false);
      return;
    }
    toast.success(t('created'));
    setCreateOpen(false);
    setForm({ subject: '', description: '', category: 'general', priority: 'medium' });
    setSaving(false);
    fetchTickets();
  }

  async function changeStatus(ticketId: string, status: string) {
    const res = await fetch(`/api/tickets/${ticketId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      toast.success(t('statusUpdated'));
      setSelected(s => (s ? { ...s, status } : s));
      fetchTickets();
    } else {
      toast.error(t('updateFailed'));
    }
  }

  async function sendReply() {
    if (!selected || !replyText.trim()) return;
    setReplying(true);
    const res = await fetch(`/api/tickets/${selected.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: replyText.trim(), is_internal: isInternal }),
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error ?? t('replyFailed'));
      setReplying(false);
      return;
    }
    // Append locally
    setSelected(s =>
      s ? { ...s, messages: [...(s.messages ?? []), json.data] } : s
    );
    setReplyText('');
    setReplying(false);
  }

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <PageEyebrow group="groupWork" />
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {t('subtitle', { count: totalCount })}
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)} className="gap-1.5">
          <Plus className="size-4" />
          {t('newTicket')}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(0) }}
            placeholder={t('searchPlaceholder')}
            className="pl-8"
          />
        </div>
        <Select value={statusFilter} onValueChange={v => { if (v) { setStatusFilter(v); setPage(0) } }}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('allStatuses')}</SelectItem>
            {['open', 'pending', 'resolved', 'closed'].map(s => (
              <SelectItem key={s} value={s}>{t(`status_${s}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* List */}
      {loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="size-6 animate-spin" />
        </div>
      ) : tickets.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center">
            <Ticket className="size-10 text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground">{t('emptyDesc')}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {tickets.map(tk => (
            <Card
              key={tk.id}
              className="cursor-pointer hover:border-primary/40 transition-colors"
              onClick={() => openDetail(tk)}
            >
              <CardContent className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium text-sm truncate">{tk.subject}</p>
                    <Badge className={`text-xs border ${STATUS_STYLE[tk.status]}`}>
                      {t(`status_${tk.status}`)}
                    </Badge>
                    <Badge variant="secondary" className={`text-xs ${PRIORITY_STYLE[tk.priority]}`}>
                      {t(`priority_${tk.priority}`)}
                    </Badge>
                    <Badge variant="outline" className="text-xs text-muted-foreground">
                      {t(`category_${tk.category}`)}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-3 mt-1.5 text-xs text-muted-foreground">
                    {tk.contact?.name && (
                      <span className="flex items-center gap-1">
                        <User className="size-3" /> {tk.contact.name}
                      </span>
                    )}
                    <span className="flex items-center gap-1">
                      <Clock className="size-3" /> {new Date(tk.created_at).toLocaleDateString()}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {canEditSettings && tk.status !== 'closed' && (
                    <Button
                      size="sm" variant="outline"
                      className="h-7 text-xs"
                      onClick={e => { e.stopPropagation(); changeStatus(tk.id, tk.status === 'resolved' ? 'closed' : 'resolved') }}
                    >
                      <CircleDot className="size-3 mr-1" />
                      {tk.status === 'resolved' ? t('status_closed') : t('status_resolved')}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{t('pageOf', { current: page + 1, total: totalPages })}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(p => p - 1)}>
              <ChevronLeft className="size-4" />
            </Button>
            <Button size="sm" variant="outline" disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('newTicket')}</DialogTitle>
            <DialogDescription>{t('newTicketDesc')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>{t('subject')}</Label>
              <Input
                value={form.subject}
                onChange={e => setForm(f => ({ ...f, subject: e.target.value }))}
                placeholder={t('subjectPlaceholder')}
              />
            </div>
            <div className="space-y-1.5">
              <Label>{t('description')}</Label>
              <Input
                value={form.description}
                onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                placeholder={t('descriptionPlaceholder')}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>{t('categoryLabel')}</Label>
                <Select value={form.category} onValueChange={v => v && setForm(f => ({ ...f, category: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['general', 'billing', 'technical', 'order', 'complaint', 'feature_request'].map(c => (
                      <SelectItem key={c} value={c}>{t(`category_${c}`)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t('priorityLabel')}</Label>
                <Select value={form.priority} onValueChange={v => v && setForm(f => ({ ...f, priority: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {['low', 'medium', 'high', 'urgent'].map(p => (
                      <SelectItem key={p} value={p}>{t(`priority_${p}`)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>{t('cancel')}</Button>
            <Button onClick={handleCreate} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin mr-1.5" />}
              {t('create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail dialog */}
      <Dialog open={!!selected} onOpenChange={open => !open && setSelected(null)}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 flex-wrap pr-6">
                  {selected.subject}
                  <Badge className={`text-xs border ${STATUS_STYLE[selected.status]}`}>
                    {t(`status_${selected.status}`)}
                  </Badge>
                </DialogTitle>
                <DialogDescription>
                  {selected.contact?.name ?? '—'} · {new Date(selected.created_at).toLocaleString()}
                </DialogDescription>
              </DialogHeader>

              {selected.description && (
                <div className="rounded-md border border-border bg-muted/50 p-3 text-sm">
                  {selected.description}
                </div>
              )}

              {/* Messages */}
              <div className="space-y-2">
                {(selected.messages ?? []).map(m => (
                  <div
                    key={m.id}
                    className={`rounded-md p-2.5 text-sm ${
                      m.is_internal
                        ? 'bg-amber-500/10 border border-amber-500/30'
                        : 'bg-muted/60 border border-border'
                    }`}
                  >
                    {m.is_internal && (
                      <p className="text-[10px] font-medium uppercase tracking-wide text-amber-500 mb-1">
                        {t('internalNote')}
                      </p>
                    )}
                    <p>{m.body}</p>
                    <p className="text-[10px] text-muted-foreground mt-1">
                      {new Date(m.created_at).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>

              {/* Reply box */}
              {canEditSettings && selected.status !== 'closed' && (
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex items-center gap-2">
                    <Input
                      value={replyText}
                      onChange={e => setReplyText(e.target.value)}
                      placeholder={t('replyPlaceholder')}
                      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply() } }}
                    />
                    <Button size="icon" onClick={sendReply} disabled={replying || !replyText.trim()}>
                      {replying ? <Loader2 className="size-4 animate-spin" /> : <MessageSquare className="size-4" />}
                    </Button>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isInternal}
                      onChange={e => setIsInternal(e.target.checked)}
                      className="accent-amber-500"
                    />
                    {t('markInternal')}
                  </label>
                </div>
              )}

              {/* Status actions */}
              {canEditSettings && (
                <div className="flex gap-2 border-t border-border pt-3">
                  <Select
                    value={selected.status}
                    onValueChange={v => v && changeStatus(selected.id, v)}
                  >
                    <SelectTrigger className="w-40 h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {['open', 'pending', 'resolved', 'closed'].map(s => (
                        <SelectItem key={s} value={s}>{t(`status_${s}`)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
