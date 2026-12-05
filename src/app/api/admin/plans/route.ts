// GET /api/admin/plans — every plan, including inactive ones (super admin only)
//
// The public read policy on `plans` hides inactive plans, so the admin
// view reads through the service role.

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
  const { data, error } = await db
    .from('plans')
    .select('*')
    .order('sort_order', { ascending: true })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // Tenants per plan, so the editor can say how many are affected
  const { data: orgs } = await db.from('organizations').select('plan_id')
  const tenantCounts: Record<string, number> = {}
  for (const o of orgs ?? []) {
    if (o.plan_id) tenantCounts[o.plan_id] = (tenantCounts[o.plan_id] ?? 0) + 1
  }

  return NextResponse.json({ data: data ?? [], tenant_counts: tenantCounts })
}
