// GET /api/admin/audit — paginated audit log (super admin only)
//
// audit_logs has a deny-all RLS policy (migration 061), so it can
// only be read with the service role after the super admin check.

import { NextRequest, NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/lib/admin/require-super-admin'
import { createServiceClient } from '@/lib/supabase/service'

export async function GET(request: NextRequest) {
  try {
    await requireSuperAdmin()
  } catch (res) {
    return res as Response
  }

  const { searchParams } = request.nextUrl
  const page = Math.max(0, Number(searchParams.get('page') ?? 0) || 0)
  const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') ?? 30) || 30))
  const q = (searchParams.get('q') ?? '').trim()

  const db = createServiceClient()
  let query = db
    .from('audit_logs')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(page * limit, page * limit + limit - 1)

  if (q) query = query.ilike('action', `%${q}%`)

  const { data, count, error } = await query
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ data: data ?? [], count: count ?? 0, page, limit })
}
