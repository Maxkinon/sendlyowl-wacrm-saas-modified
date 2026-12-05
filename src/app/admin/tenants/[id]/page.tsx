'use client'

import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { AdminShell } from '@/components/admin/admin-shell'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Loader2, ArrowLeft, Building2, Users, Wifi, ExternalLink, SlidersHorizontal } from 'lucide-react'
import { toast } from 'sonner'

interface Company {
  id: string
  name: string
  created_at: string
  whatsapp_config: { status: string; phone_number_id: string; is_coexistence: boolean }[] | null
  members: { count: number }[]
}

type LimitKey =
  | 'max_companies' | 'max_seats' | 'max_channels' | 'max_contacts'
  | 'max_messages' | 'max_ai_replies' | 'max_products'

interface Organization extends Record<LimitKey, number> {
  id: string
  name: string
  status: string
  plan_id: string | null
  trial_ends_at: string | null
  created_at: string
}

interface OrgDetail {
  organization: Organization
  companies: Company[]
  subscription: {
    status: string; plan_id: string; current_period_end: string | null
  } | null
}

interface PlanOption extends Record<LimitKey, number> {
  id: string
  name: string
  is_active: boolean
}

const LIMITS: { key: LimitKey; label: string }[] = [
  { key: 'max_companies',  label: 'Companies' },
  { key: 'max_seats',      label: 'Seats' },
  { key: 'max_channels',   label: 'Channels' },
  { key: 'max_contacts',   label: 'Contacts' },
  { key: 'max_messages',   label: 'Messages / mo' },
  { key: 'max_ai_replies', label: 'AI replies / mo' },
  { key: 'max_products',   label: 'Products' },
]

const STATUS_COLOR: Record<string, string> = {
  trial:     'bg-blue-500/15 text-blue-300 border-blue-500/30',
  active:    'bg-green-500/15 text-green-300 border-green-500/30',
  suspended: 'bg-red-500/15 text-red-300 border-red-500/30',
  cancelled: 'bg-zinc-700 text-zinc-400',
  past_due:  'bg-amber-500/15 text-amber-300 border-amber-500/30',
}

const fmtLimit = (n: number | undefined) =>
  n === undefined || n === null ? '—' : n < 0 ? 'Unlimited' : n.toLocaleString()

export default function TenantDetailPage() {
  const { id } = useParams<{ id: string }>()
  const [data, setData] = useState<OrgDetail | null>(null)
  const [plans, setPlans] = useState<PlanOption[]>([])
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)

  const [planChoice, setPlanChoice] = useState<string>('')
  const [trialDays, setTrialDays] = useState('14')
  const [limitsOpen, setLimitsOpen] = useState(false)
  const [limitsForm, setLimitsForm] = useState<Record<LimitKey, string> | null>(null)

  const reloadOrg = useCallback(async () => {
    const res = await fetch(`/api/admin/tenants/${id}`)
    const json = res.ok ? await res.json() : null
    setData(json)
    if (json?.organization) setPlanChoice(json.organization.plan_id ?? '')
    return json
  }, [id])

  useEffect(() => {
    Promise.all([
      // eslint-disable-next-line react-hooks/set-state-in-effect
      reloadOrg(),
      fetch('/api/admin/plans').then(r => (r.ok ? r.json() : { data: [] })).then(j => setPlans(j.data ?? [])),
    ]).finally(() => setLoading(false))
  }, [reloadOrg])

  async function act(action: string, extra: Record<string, unknown> = {}, success?: string) {
    setActing(true)
    const res = await fetch('/api/admin/tenants', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ org_id: id, action, ...extra }),
    })
    const json = await res.json().catch(() => ({}))
    if (res.ok) {
      toast.success(success ?? 'Saved')
      await reloadOrg()
    } else {
      toast.error(json.error ?? 'Failed')
    }
    setActing(false)
    return res.ok
  }

  async function impersonate() {
    setActing(true)
    const res = await fetch('/api/admin/impersonate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ org_id: id }),
    })
    if (res.ok) { toast.success('Impersonation started — opening tenant dashboard'); window.open('/dashboard', '_blank') }
    else { const j = await res.json(); toast.error(j.error ?? 'Failed') }
    setActing(false)
  }

  function changePlan() {
    if (!planChoice) { toast.error('Choose a plan'); return }
    const name = plans.find(p => p.id === planChoice)?.name ?? planChoice
    act('change_plan', { plan_id: planChoice }, `Moved to ${name}. Limits updated.`)
  }

  function extendTrial() {
    const days = Number(trialDays)
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      toast.error('Days must be a whole number from 1 to 365')
      return
    }
    act('extend_trial', { days }, `Trial set to end in ${days} days`)
  }

  function openLimits() {
    if (!data) return
    const f = {} as Record<LimitKey, string>
    for (const { key } of LIMITS) f[key] = String(data.organization[key] ?? 0)
    setLimitsForm(f)
    setLimitsOpen(true)
  }

  async function saveLimits() {
    if (!limitsForm) return
    const limits: Record<string, number> = {}
    for (const { key, label } of LIMITS) {
      const n = Number(limitsForm[key])
      if (limitsForm[key].trim() === '' || !Number.isInteger(n) || n < -1) {
        toast.error(`${label} must be a whole number (-1 = unlimited)`)
        return
      }
      limits[key] = n
    }
    const ok = await act('set_limits', { limits }, 'Custom limits saved')
    if (ok) setLimitsOpen(false)
  }

  if (loading) return (
    <AdminShell>
      <div className="flex items-center justify-center py-20 text-zinc-500">
        <Loader2 className="size-6 animate-spin" />
      </div>
    </AdminShell>
  )

  if (!data?.organization) return (
    <AdminShell>
      <p className="text-zinc-500">Organization not found.</p>
    </AdminShell>
  )

  const { organization: org, companies, subscription } = data
  const currentPlan = plans.find(p => p.id === org.plan_id)
  // Limits differ from the plan's defaults when a custom override is set
  const hasCustomLimits = !!currentPlan && LIMITS.some(({ key }) => currentPlan[key] !== org[key])

  return (
    <AdminShell>
      <div className="space-y-6 max-w-4xl">
        {/* Back */}
        <Link href="/admin/tenants" className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-300 transition-colors">
          <ArrowLeft className="size-4" /> All tenants
        </Link>

        {/* Header */}
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-2xl font-bold text-zinc-100">{org.name}</h1>
            <p className="text-xs text-zinc-600 font-mono mt-1">{org.id}</p>
          </div>
          <Badge className={`text-xs border ${STATUS_COLOR[org.status] ?? 'bg-zinc-700 text-zinc-400'}`}>
            {org.status}
          </Badge>
        </div>

        {/* Meta cards */}
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: 'Plan',       value: currentPlan?.name ?? org.plan_id ?? 'None' },
            { label: 'Companies',  value: `${companies.length} / ${fmtLimit(org.max_companies)}` },
            { label: 'Created',    value: new Date(org.created_at).toLocaleDateString() },
          ].map(({ label, value }) => (
            <Card key={label} className="bg-zinc-900 border-zinc-800">
              <CardHeader className="pb-1"><CardTitle className="text-xs text-zinc-500">{label}</CardTitle></CardHeader>
              <CardContent><p className="text-lg font-semibold text-zinc-100">{value}</p></CardContent>
            </Card>
          ))}
        </div>

        {/* Status actions */}
        <Card className="bg-zinc-900 border-zinc-800">
          <CardHeader><CardTitle className="text-sm text-zinc-400">Account status</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={acting} onClick={impersonate}
              className="bg-amber-600 hover:bg-amber-700 text-white">
              <ExternalLink className="size-3.5 mr-1.5" /> Impersonate
            </Button>
            {org.status !== 'active' && (
              <Button size="sm" variant="outline" disabled={acting} onClick={() => act('activate', {}, 'Tenant activated')}
                className="border-green-700 text-green-400 hover:bg-green-950/30">
                Activate
              </Button>
            )}
            {org.status !== 'suspended' && (
              <Button size="sm" variant="outline" disabled={acting} onClick={() => act('suspend', {}, 'Tenant suspended')}
                className="border-red-800 text-red-400 hover:bg-red-950/30">
                Suspend
              </Button>
            )}
            {org.status !== 'cancelled' && (
              <Button size="sm" variant="outline" disabled={acting} onClick={() => act('cancel', {}, 'Tenant cancelled')}
                className="border-zinc-700 text-zinc-400 hover:bg-zinc-800">
                Cancel
              </Button>
            )}
          </CardContent>
        </Card>

        {/* Plan & limits */}
        <Card className="bg-zinc-900 border-zinc-800">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-sm text-zinc-400">Plan & limits</CardTitle>
            {hasCustomLimits && (
              <span className="text-[10px] uppercase tracking-wide text-amber-400">custom limits</span>
            )}
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Limits table */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {LIMITS.map(({ key, label }) => (
                <div key={key} className="rounded-md border border-zinc-800 p-2.5">
                  <p className="text-[11px] text-zinc-500">{label}</p>
                  <p className={`text-sm font-semibold ${currentPlan && currentPlan[key] !== org[key] ? 'text-amber-300' : 'text-zinc-100'}`}>
                    {fmtLimit(org[key])}
                  </p>
                </div>
              ))}
              <div className="rounded-md border border-zinc-800 p-2.5">
                <p className="text-[11px] text-zinc-500">Trial ends</p>
                <p className="text-sm font-semibold text-zinc-100">
                  {org.trial_ends_at ? new Date(org.trial_ends_at).toLocaleDateString() : '—'}
                </p>
              </div>
            </div>

            {/* Change plan */}
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-zinc-400">Change plan</Label>
                <Select value={planChoice} onValueChange={v => v && setPlanChoice(v)}>
                  <SelectTrigger className="w-48 bg-zinc-800 border-zinc-700 text-zinc-200 h-9">
                    <SelectValue placeholder="Choose a plan" />
                  </SelectTrigger>
                  <SelectContent className="bg-zinc-900 border-zinc-700">
                    {plans.map(p => (
                      <SelectItem key={p.id} value={p.id} className="text-zinc-300">
                        {p.name}{!p.is_active && ' (inactive)'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button size="sm" disabled={acting || !planChoice} onClick={changePlan} className="h-9">
                Apply plan
              </Button>
              <Button size="sm" variant="outline" disabled={acting} onClick={openLimits}
                className="h-9 border-zinc-700 text-zinc-300 hover:bg-zinc-800">
                <SlidersHorizontal className="size-3.5 mr-1.5" /> Custom limits
              </Button>
            </div>
            <p className="text-xs text-zinc-600 -mt-3">
              Applying a plan copies its limits to this tenant and replaces any custom limits. It does not
              charge the tenant; payment still happens through Razorpay or Stripe.
            </p>

            {/* Extend trial */}
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-zinc-400">Trial length from today (days)</Label>
                <Input type="number" min="1" max="365" value={trialDays}
                  onChange={e => setTrialDays(e.target.value)}
                  className="w-32 h-9 bg-zinc-800 border-zinc-700 text-zinc-200" />
              </div>
              <Button size="sm" variant="outline" disabled={acting} onClick={extendTrial}
                className="h-9 border-blue-700 text-blue-400 hover:bg-blue-950/30">
                Set trial
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Companies */}
        <Card className="bg-zinc-900 border-zinc-800">
          <CardHeader>
            <CardTitle className="text-sm text-zinc-400 flex items-center gap-2">
              <Building2 className="size-4" /> Companies ({companies.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {companies.length === 0 ? (
              <p className="px-4 py-6 text-zinc-600 text-sm">No companies yet</p>
            ) : (
              <div className="divide-y divide-zinc-800">
                {companies.map(c => {
                  const wa = Array.isArray(c.whatsapp_config) ? c.whatsapp_config[0] : null
                  const memberCount = Array.isArray(c.members) ? (c.members[0] as { count: number })?.count ?? 0 : 0
                  return (
                    <div key={c.id} className="flex items-center justify-between px-4 py-3">
                      <div>
                        <p className="text-sm font-medium text-zinc-200">{c.name}</p>
                        <p className="text-xs text-zinc-600">{new Date(c.created_at).toLocaleDateString()}</p>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-zinc-500">
                        <span className="flex items-center gap-1"><Users className="size-3" /> {memberCount}</span>
                        {wa && (
                          <span className={`flex items-center gap-1 ${wa.status === 'connected' ? 'text-green-400' : 'text-zinc-500'}`}>
                            <Wifi className="size-3" />
                            {wa.status === 'connected' ? 'Connected' : 'Disconnected'}
                            {wa.is_coexistence && ' (Coex)'}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Subscription */}
        <Card className="bg-zinc-900 border-zinc-800">
          <CardHeader><CardTitle className="text-sm text-zinc-400">Gateway subscription</CardTitle></CardHeader>
          <CardContent>
            {subscription ? (
              <div className="grid grid-cols-3 gap-4 text-sm">
                <div><p className="text-zinc-500 text-xs">Status</p><p className="text-zinc-200 mt-1 capitalize">{subscription.status}</p></div>
                <div><p className="text-zinc-500 text-xs">Plan</p><p className="text-zinc-200 mt-1">{subscription.plan_id}</p></div>
                <div><p className="text-zinc-500 text-xs">Renews</p><p className="text-zinc-200 mt-1">{subscription.current_period_end ? new Date(subscription.current_period_end).toLocaleDateString() : '—'}</p></div>
              </div>
            ) : (
              <p className="text-sm text-zinc-500">No paid subscription. The tenant has not checked out through Razorpay or Stripe.</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Custom limits dialog */}
      <Dialog open={limitsOpen} onOpenChange={setLimitsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Custom limits for {org.name}</DialogTitle>
            <DialogDescription>
              Overrides this tenant&apos;s plan limits. Enter -1 for unlimited. Applying a plan later
              replaces these values.
            </DialogDescription>
          </DialogHeader>
          {limitsForm && (
            <div className="grid grid-cols-2 gap-3">
              {LIMITS.map(({ key, label }) => (
                <div key={key} className="space-y-1.5">
                  <Label>{label}</Label>
                  <Input type="number" step="1" min="-1" value={limitsForm[key]}
                    onChange={e => setLimitsForm(f => (f ? { ...f, [key]: e.target.value } : f))} />
                  {currentPlan && (
                    <p className="text-[11px] text-muted-foreground">Plan default: {fmtLimit(currentPlan[key])}</p>
                  )}
                </div>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setLimitsOpen(false)}>Cancel</Button>
            <Button onClick={saveLimits} disabled={acting}>
              {acting && <Loader2 className="size-4 animate-spin mr-1.5" />}
              Save limits
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminShell>
  )
}
