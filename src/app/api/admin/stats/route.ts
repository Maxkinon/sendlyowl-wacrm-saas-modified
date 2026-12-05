// GET /api/admin/stats — platform-wide metrics for the admin dashboard
import { NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/lib/admin/require-super-admin'
import { createServiceClient } from '@/lib/supabase/service'

export async function GET() {
  try {
    await requireSuperAdmin()
  } catch (res) {
    return res as Response
  }

  const db = createServiceClient()

  const [orgs, accounts, messages, subs] = await Promise.all([
    db.from('organizations').select('id, status', { count: 'exact', head: false }),
    db.from('accounts').select('id', { count: 'exact', head: true }),
    db.from('messages').select('id', { count: 'exact', head: true }),
    db.from('subscriptions').select('status, plan_id'),
  ])

  const orgRows = orgs.data ?? []
  const byStatus = orgRows.reduce<Record<string, number>>((acc, o) => {
    acc[o.status] = (acc[o.status] ?? 0) + 1
    return acc
  }, {})

  const subRows = subs.data ?? []
  const activeRevenue = subRows.filter(s => s.status === 'active').length

  return NextResponse.json({
    total_organizations: orgs.count ?? 0,
    total_companies:     accounts.count ?? 0,
    total_messages:      messages.count ?? 0,
    active_subscriptions: activeRevenue,
    by_status: byStatus,
  })
}
