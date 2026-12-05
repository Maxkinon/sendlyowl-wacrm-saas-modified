'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AdminShell } from '@/components/admin/admin-shell'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Loader2, CheckCircle2, Pencil } from 'lucide-react'

// Mirrors the `plans` table in migration 063.
// Prices are minor units (paise / cents). -1 means custom price / unlimited limit.
interface Plan {
  id: string
  name: string
  price_inr: number
  price_usd: number
  max_companies: number
  max_seats: number
  max_channels: number
  max_contacts: number
  max_messages: number
  max_ai_replies: number
  max_products: number
  trial_days: number
  sort_order: number
  is_active: boolean
}

const LIMITS: { key: keyof Plan; label: string }[] = [
  { key: 'max_companies',  label: 'Companies' },
  { key: 'max_seats',      label: 'Seats' },
  { key: 'max_channels',   label: 'Channels' },
  { key: 'max_contacts',   label: 'Contacts' },
  { key: 'max_messages',   label: 'Messages / mo' },
  { key: 'max_ai_replies', label: 'AI replies / mo' },
  { key: 'max_products',   label: 'Products' },
]

function formatLimit(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  if (value < 0) return 'Unlimited'
  return value.toLocaleString()
}

function formatPrice(minor: number | null | undefined, symbol: string, locale: string): string {
  if (minor === null || minor === undefined) return '—'
  if (minor < 0) return 'Custom'
  return `${symbol}${(minor / 100).toLocaleString(locale, { maximumFractionDigits: 2 })}`
}

// Form state keeps everything as strings so inputs can be edited freely.
type FormState = Record<string, string> & { is_active: string }

function toForm(p: Plan): FormState {
  const f: FormState = {
    name: p.name,
    // Edited in major units (rupees / dollars); -1 stays -1 (custom)
    price_inr: p.price_inr < 0 ? '-1' : String(p.price_inr / 100),
    price_usd: p.price_usd < 0 ? '-1' : String(p.price_usd / 100),
    trial_days: String(p.trial_days),
    sort_order: String(p.sort_order),
    is_active: p.is_active ? 'true' : 'false',
  }
  for (const { key } of LIMITS) f[key] = String(p[key])
  return f
}

export default function PlansPage() {
  const [plans, setPlans] = useState<Plan[]>([])
  const [tenantCounts, setTenantCounts] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [editing, setEditing] = useState<Plan | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [applyToExisting, setApplyToExisting] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/plans')
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      setError(json.error ?? 'Could not load plans')
    } else {
      setError(null)
      setPlans(json.data ?? [])
      setTenantCounts(json.tenant_counts ?? {})
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
  }, [load])

  function openEdit(p: Plan) {
    setEditing(p)
    setForm(toForm(p))
    setApplyToExisting(false)
  }

  async function save() {
    if (!editing || !form) return

    // Convert and validate before sending
    const payload: Record<string, unknown> = { name: form.name.trim() }
    const parseMajor = (raw: string, label: string): number | null => {
      const n = Number(raw)
      if (raw.trim() === '' || Number.isNaN(n)) { toast.error(`${label} must be a number`); return null }
      if (n === -1) return -1
      if (n < 0) { toast.error(`${label} must be 0 or more (or -1 for custom)`); return null }
      return Math.round(n * 100)
    }
    const inr = parseMajor(form.price_inr, 'INR price'); if (inr === null) return
    const usd = parseMajor(form.price_usd, 'USD price'); if (usd === null) return
    payload.price_inr = inr
    payload.price_usd = usd

    const ints: [string, string, number][] = [
      ...LIMITS.map(l => [l.key as string, l.label, -1] as [string, string, number]),
      ['trial_days', 'Trial days', 0],
      ['sort_order', 'Sort order', 0],
    ]
    for (const [key, label, min] of ints) {
      const n = Number(form[key])
      if (form[key].trim() === '' || !Number.isInteger(n) || n < min) {
        toast.error(`${label} must be a whole number${min === -1 ? ' (-1 = unlimited)' : ' of 0 or more'}`)
        return
      }
      payload[key] = n
    }
    payload.is_active = form.is_active === 'true'
    payload.apply_to_existing = applyToExisting

    setSaving(true)
    const res = await fetch(`/api/admin/plans/${editing.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const json = await res.json().catch(() => ({}))
    setSaving(false)

    if (!res.ok) {
      toast.error(json.error ?? 'Could not save plan')
      return
    }
    toast.success(
      applyToExisting
        ? `Plan saved. Limits updated for ${json.orgs_updated ?? 0} tenant(s).`
        : 'Plan saved. Existing tenants keep their current limits.'
    )
    setEditing(null)
    load()
  }

  const set = (key: string, value: string) => setForm(f => (f ? { ...f, [key]: value } : f))

  return (
    <AdminShell>
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-zinc-100">Plans</h1>
          <p className="text-sm text-zinc-500 mt-1">Pricing tiers and limits. Click Edit to change a plan.</p>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 text-zinc-500"><Loader2 className="size-4 animate-spin" /> Loading…</div>
        ) : error ? (
          <p className="text-sm text-red-400">Could not load plans: {error}</p>
        ) : plans.length === 0 ? (
          <p className="text-sm text-zinc-500">No plans found. Migration 063 seeds the default plans.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {plans.map(plan => (
              <Card key={plan.id} className={`bg-zinc-900 border-zinc-800 ${!plan.is_active ? 'opacity-60' : ''}`}>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-zinc-100 flex items-center gap-2">
                      {plan.name}
                      {plan.is_active
                        ? <CheckCircle2 className="size-4 text-green-400" />
                        : <span className="text-[10px] uppercase tracking-wide text-zinc-500">inactive</span>}
                    </CardTitle>
                    <Button size="sm" variant="ghost" onClick={() => openEdit(plan)}
                      className="h-7 gap-1 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800">
                      <Pencil className="size-3.5" /> Edit
                    </Button>
                  </div>
                  <div className="mt-1 space-y-0.5">
                    <p className="text-xl font-bold text-zinc-100">
                      {formatPrice(plan.price_inr, '₹', 'en-IN')}
                      {plan.price_inr >= 0 && <span className="text-sm font-normal text-zinc-500">/mo</span>}
                    </p>
                    <p className="text-sm text-zinc-500">
                      {formatPrice(plan.price_usd, '$', 'en-US')}{plan.price_usd >= 0 && '/mo USD'}
                    </p>
                    <p className="text-xs text-zinc-600">{tenantCounts[plan.id] ?? 0} tenant(s) on this plan</p>
                  </div>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-1.5 text-xs text-zinc-400">
                    {LIMITS.map(({ key, label }) => (
                      <li key={key} className="flex justify-between">
                        <span className="text-zinc-500">{label}</span>
                        <span className="text-zinc-200 font-medium">{formatLimit(plan[key] as number)}</span>
                      </li>
                    ))}
                    <li className="flex justify-between pt-1 border-t border-zinc-800">
                      <span className="text-zinc-500">Trial</span>
                      <span className="text-zinc-200 font-medium">
                        {plan.trial_days > 0 ? `${plan.trial_days} days` : 'None'}
                      </span>
                    </li>
                  </ul>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      <Dialog open={!!editing} onOpenChange={open => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit {editing?.name} plan</DialogTitle>
            <DialogDescription>
              Prices are per month. Enter -1 for a custom price or an unlimited limit.
            </DialogDescription>
          </DialogHeader>

          {form && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label>Name</Label>
                <Input value={form.name} onChange={e => set('name', e.target.value)} />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Price (₹ INR)</Label>
                  <Input type="number" step="0.01" value={form.price_inr} onChange={e => set('price_inr', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Price ($ USD)</Label>
                  <Input type="number" step="0.01" value={form.price_usd} onChange={e => set('price_usd', e.target.value)} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground -mt-2">
                This changes the price shown in the app. Payment amounts come from the plan IDs in
                Razorpay and Stripe, so update those too.
              </p>

              <div className="grid grid-cols-2 gap-3">
                {LIMITS.map(({ key, label }) => (
                  <div key={key} className="space-y-1.5">
                    <Label>{label}</Label>
                    <Input type="number" step="1" min="-1" value={form[key]} onChange={e => set(key, e.target.value)} />
                  </div>
                ))}
                <div className="space-y-1.5">
                  <Label>Trial days</Label>
                  <Input type="number" step="1" min="0" value={form.trial_days} onChange={e => set('trial_days', e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label>Sort order</Label>
                  <Input type="number" step="1" min="0" value={form.sort_order} onChange={e => set('sort_order', e.target.value)} />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-md border border-border p-3">
                <div>
                  <p className="text-sm font-medium">Active</p>
                  <p className="text-xs text-muted-foreground">Inactive plans are hidden from the tenant billing page.</p>
                </div>
                <Switch checked={form.is_active === 'true'} onCheckedChange={v => set('is_active', v ? 'true' : 'false')} />
              </div>

              <div className="flex items-center justify-between rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
                <div>
                  <p className="text-sm font-medium">Apply new limits to existing tenants</p>
                  <p className="text-xs text-muted-foreground">
                    {tenantCounts[editing?.id ?? ''] ?? 0} tenant(s) are on this plan. If off, only
                    tenants who join or switch to it later get the new limits. Custom limits set on a
                    tenant are overwritten.
                  </p>
                </div>
                <Switch checked={applyToExisting} onCheckedChange={setApplyToExisting} />
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button onClick={save} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin mr-1.5" />}
              Save plan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminShell>
  )
}
