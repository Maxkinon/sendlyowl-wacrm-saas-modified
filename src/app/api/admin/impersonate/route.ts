// POST /api/admin/impersonate
//
// Sets a cookie that tells the app "this super admin is currently
// acting as a tenant user". The impersonation banner reads this
// cookie and shows a "Return to admin" button.
//
// This does NOT sign the super admin into the tenant's Supabase
// session — it just records who they're viewing, so the super admin
// remains authenticated as themselves but sees org-scoped data.
//
// A full session-swap would require exchanging auth tokens server-side
// which Supabase Auth doesn't support cleanly. The cookie approach
// keeps things auditable and reversible.

import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { requireSuperAdmin, writeAuditLog } from '@/lib/admin/require-super-admin'
import { createServiceClient } from '@/lib/supabase/service'

export const IMPERSONATION_COOKIE = 'sendly_admin_impersonating'

export async function POST(request: NextRequest) {
  let actorId: string
  try {
    const r = await requireSuperAdmin()
    actorId = r.userId
  } catch (res) {
    return res as Response
  }

  const body = await request.json()
  const { org_id, action } = body

  if (action === 'stop') {
    const jar = await cookies()
    jar.delete(IMPERSONATION_COOKIE)
    return NextResponse.json({ ok: true, stopped: true })
  }

  if (!org_id) {
    return NextResponse.json({ error: 'org_id required' }, { status: 400 })
  }

  // Verify org exists
  const db = createServiceClient()
  const { data: org } = await db
    .from('organizations')
    .select('id, name')
    .eq('id', org_id)
    .maybeSingle()

  if (!org) {
    return NextResponse.json({ error: 'Organization not found' }, { status: 404 })
  }

  // Write audit log before granting access
  await writeAuditLog({
    actorId,
    action: 'impersonate.start',
    targetType: 'organization',
    targetId: org_id,
    meta: { org_name: org.name },
    ipAddress: request.headers.get('x-forwarded-for') ?? undefined,
  })

  // Set impersonation cookie (httpOnly, sameSite strict, 2h max)
  const jar = await cookies()
  jar.set(IMPERSONATION_COOKIE, JSON.stringify({
    org_id,
    org_name: org.name,
    admin_id: actorId,
    started_at: new Date().toISOString(),
  }), {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    maxAge: 60 * 60 * 2, // 2 hours
  })

  return NextResponse.json({ ok: true, org_id, org_name: org.name })
}
