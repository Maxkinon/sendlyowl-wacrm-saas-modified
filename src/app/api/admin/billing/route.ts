// GET /api/admin/billing — all subscriptions across tenants (super admin only)
//
// subscriptions RLS only lets members of the same organization read a
// row (migration 063), so the platform-wide view needs the service role.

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
    .from('subscriptions')
    .select('*, organizations:organizations(name)')
    .order('created_at', { ascending: false })
    .limit(200)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ data: data ?? [] })
}
