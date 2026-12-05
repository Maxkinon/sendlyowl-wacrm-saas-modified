// PATCH /api/admin/plans/[id] — edit a plan (super admin only)
//
// Body: any of name, price_inr, price_usd (minor units, -1 = custom),
// max_* limits (-1 = unlimited), trial_days, sort_order, is_active,
// plus apply_to_existing (boolean).
//
// Organizations keep their own copy of plan limits (migration 063), so
// editing a plan does not change what existing tenants get unless
// apply_to_existing is true. Gateway prices (Razorpay / Stripe) are not
// changed here; update the gateway plan separately.

import { NextRequest, NextResponse } from 'next/server'
import { requireSuperAdmin, writeAuditLog } from '@/lib/admin/require-super-admin'
import { createServiceClient } from '@/lib/supabase/service'

const INTEGER_FIELDS = [
  'price_inr', 'price_usd',
  'max_companies', 'max_seats', 'max_channels', 'max_contacts',
  'max_messages', 'max_ai_replies', 'max_products',
  'trial_days', 'sort_order',
] as const

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  let actorId: string
  try {
    actorId = (await requireSuperAdmin()).userId
  } catch (res) {
    return res as Response
  }

  const { id } = await params
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const updates: Record<string, unknown> = {}

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) {
      return NextResponse.json({ error: 'name must be a non-empty string' }, { status: 400 })
    }
    updates.name = body.name.trim()
  }

  for (const field of INTEGER_FIELDS) {
    if (body[field] === undefined) continue
    const v = body[field]
    const min = field === 'trial_days' || field === 'sort_order' ? 0 : -1
    if (!Number.isInteger(v) || v < min) {
      return NextResponse.json(
        { error: `${field} must be a whole number ${min === -1 ? '(-1 = unlimited)' : '>= 0'}`, field },
        { status: 400 }
      )
    }
    updates[field] = v
  }

  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') {
      return NextResponse.json({ error: 'is_active must be true or false' }, { status: 400 })
    }
    updates.is_active = body.is_active
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })
  }

  const db = createServiceClient()
  const { data: plan, error } = await db
    .from('plans')
    .update(updates)
    .eq('id', id)
    .select()
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!plan) return NextResponse.json({ error: 'Plan not found' }, { status: 404 })

  // Optionally push the new limits to every organization on this plan
  let orgsUpdated = 0
  if (body.apply_to_existing === true) {
    const { data: orgs, error: orgErr } = await db
      .from('organizations')
      .select('id')
      .eq('plan_id', id)
    if (orgErr) return NextResponse.json({ error: orgErr.message }, { status: 500 })

    for (const org of orgs ?? []) {
      const { error: applyErr } = await db.rpc('apply_plan_to_org', {
        p_org_id: org.id,
        p_plan_id: id,
      })
      if (applyErr) {
        return NextResponse.json(
          { error: `Plan saved, but updating tenants failed after ${orgsUpdated}: ${applyErr.message}` },
          { status: 500 }
        )
      }
      orgsUpdated++
    }
  }

  await writeAuditLog({
    actorId,
    action: 'plan.update',
    targetType: 'plan',
    targetId: id,
    meta: { changes: updates, applied_to_orgs: orgsUpdated },
    ipAddress: request.headers.get('x-forwarded-for') ?? undefined,
  })

  return NextResponse.json({ data: plan, orgs_updated: orgsUpdated })
}
