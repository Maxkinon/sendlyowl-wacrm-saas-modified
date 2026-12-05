// GET  /api/admin/support — all platform tickets (super admin)
// PATCH /api/admin/support — update status / add resolution
// ============================================================

import { NextRequest, NextResponse } from 'next/server'
import { requireSuperAdmin, writeAuditLog } from '@/lib/admin/require-super-admin'
import { createServiceClient } from '@/lib/supabase/service'

const VALID_STATUSES = ['open', 'in_progress', 'resolved', 'closed']

export async function GET(request: NextRequest) {
  try {
    await requireSuperAdmin()
  } catch (res) {
    return res as Response
  }

  const db = createServiceClient()
  const { searchParams } = request.nextUrl
  const status = searchParams.get('status') ?? ''

  let query = db
    .from('platform_tickets')
    .select('*, organizations:organizations(id, name, plan_id, status)')
    .order('created_at', { ascending: false })
    .limit(100)

  if (status) query = query.eq('status', status)

  const { data, error } = await query

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ data: data ?? [] })
}

export async function PATCH(request: NextRequest) {
  let actorId: string
  try {
    const r = await requireSuperAdmin()
    actorId = r.userId
  } catch (res) {
    return res as Response
  }

  const body = await request.json()
  const { ticket_id, status, resolution } = body

  if (!ticket_id) {
    return NextResponse.json({ error: 'ticket_id required' }, { status: 400 })
  }
  if (status && !VALID_STATUSES.includes(status)) {
    return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
  }

  const updates: Record<string, unknown> = {}
  if (status) {
    updates.status = status
    if (status === 'resolved' || status === 'closed') {
      updates.resolved_at = new Date().toISOString()
    }
  }
  if (typeof resolution === 'string' && resolution.trim()) {
    updates.resolution = resolution.trim()
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })
  }

  const db = createServiceClient()
  const { data, error } = await db
    .from('platform_tickets')
    .update(updates)
    .eq('id', ticket_id)
    .select()
    .single()

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? 'Ticket not found' },
      { status: error ? 500 : 404 }
    )
  }

  await writeAuditLog({
    actorId,
    action: status ? `support.${status}` : 'support.resolution_added',
    targetType: 'platform_ticket',
    targetId: ticket_id,
    meta: { resolution: updates.resolution ?? null },
    ipAddress: request.headers.get('x-forwarded-for') ?? undefined,
  })

  return NextResponse.json({ data })
}
