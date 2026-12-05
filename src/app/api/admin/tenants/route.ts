// GET  /api/admin/tenants — paginated organization list
// POST /api/admin/tenants — update an org's status or plan

import { NextRequest, NextResponse } from 'next/server'
import { requireSuperAdmin, writeAuditLog } from '@/lib/admin/require-super-admin'
import { createServiceClient } from '@/lib/supabase/service'

export async function GET(request: NextRequest) {
  try {
    await requireSuperAdmin()
  } catch (res) {
    return res as Response
  }

  const db = createServiceClient()
  const { searchParams } = request.nextUrl
  const page   = Math.max(0, Number(searchParams.get('page')  ?? 0))
  const limit  = Math.min(50, Number(searchParams.get('limit') ?? 20))
  const search = searchParams.get('q') ?? ''
  const status = searchParams.get('status') ?? ''

  let query = db
    .from('organizations')
    .select(`
      id, name, status, plan_id, trial_ends_at, max_companies,
      created_at, owner_user_id,
      accounts:accounts(id),
      subscriptions:subscriptions(status, plan_id, current_period_end)
    `, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(page * limit, page * limit + limit - 1)

  if (search) query = query.ilike('name', `%${search}%`)
  if (status) query = query.eq('status', status)

  const { data, count, error } = await query

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ data, count, page, limit })
}

export async function POST(request: NextRequest) {
  let actorId: string
  try {
    const r = await requireSuperAdmin()
    actorId = r.userId
  } catch (res) {
    return res as Response
  }

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { org_id, action } = body

  if (!org_id || !action) {
    return NextResponse.json({ error: 'org_id and action required' }, { status: 400 })
  }

  const db = createServiceClient()
  const VALID_ACTIONS = ['activate', 'suspend', 'cancel', 'extend_trial', 'change_plan', 'set_limits']

  if (!VALID_ACTIONS.includes(action)) {
    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 })
  }

  const meta: Record<string, unknown> = {}

  // ── change_plan: move the tenant onto a plan and copy its limits ──
  if (action === 'change_plan') {
    const planId = body.plan_id
    if (typeof planId !== 'string' || !planId) {
      return NextResponse.json({ error: 'plan_id required' }, { status: 400 })
    }
    const { error } = await db.rpc('apply_plan_to_org', { p_org_id: org_id, p_plan_id: planId })
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    meta.plan_id = planId
  } else {
    const updates: Record<string, unknown> = {}

    if (action === 'activate')  updates.status = 'active'
    if (action === 'suspend')   updates.status = 'suspended'
    if (action === 'cancel')    updates.status = 'cancelled'

    // ── extend_trial: N days from now (default 14) ──
    if (action === 'extend_trial') {
      const days = body.days === undefined ? 14 : body.days
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        return NextResponse.json({ error: 'days must be a whole number from 1 to 365' }, { status: 400 })
      }
      updates.status = 'trial'
      updates.trial_ends_at = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
      meta.days = days
    }

    // ── set_limits: per-tenant override of plan limits (-1 = unlimited) ──
    if (action === 'set_limits') {
      const LIMIT_FIELDS = [
        'max_companies', 'max_seats', 'max_channels', 'max_contacts',
        'max_messages', 'max_ai_replies', 'max_products',
      ]
      const limits = body.limits
      if (!limits || typeof limits !== 'object') {
        return NextResponse.json({ error: 'limits object required' }, { status: 400 })
      }
      for (const field of LIMIT_FIELDS) {
        if (limits[field] === undefined) continue
        const v = limits[field]
        if (!Number.isInteger(v) || v < -1) {
          return NextResponse.json(
            { error: `${field} must be a whole number (-1 = unlimited)`, field },
            { status: 400 }
          )
        }
        updates[field] = v
      }
      if (Object.keys(updates).length === 0) {
        return NextResponse.json({ error: 'No valid limits given' }, { status: 400 })
      }
      meta.limits = updates
    }

    const { data, error } = await db
      .from('organizations')
      .update(updates)
      .eq('id', org_id)
      .select('id')
      .maybeSingle()

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (!data) return NextResponse.json({ error: 'Organization not found' }, { status: 404 })
  }

  await writeAuditLog({
    actorId,
    action: `org.${action}`,
    targetType: 'organization',
    targetId: org_id,
    meta,
    ipAddress: request.headers.get('x-forwarded-for') ?? undefined,
  })

  return NextResponse.json({ ok: true })
}
