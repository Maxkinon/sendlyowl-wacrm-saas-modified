// ============================================================
// require-super-admin.ts
//
// Server-side guard for /api/admin/* routes.
// Verifies the caller is a super admin using the service-role
// client (bypasses RLS on super_admins table).
//
// Usage in a route handler:
//   const { userId } = await requireSuperAdmin()
//   // throws NextResponse 401/403 on failure
// ============================================================

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'

export async function requireSuperAdmin(): Promise<{ userId: string }> {
  // 1. Auth — confirm a session exists
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    throw NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // 2. Check super_admins table using service role (bypasses RLS)
  const admin = createServiceClient()
  const { data, error } = await admin
    .from('super_admins')
    .select('id')
    .eq('user_id', user.id)
    .maybeSingle()

  if (error || !data) {
    throw NextResponse.json(
      { error: 'Forbidden', message: 'Super admin access required.' },
      { status: 403 }
    )
  }

  return { userId: user.id }
}

/** Write a super_admin audit log entry. Never throws — best-effort. */
export async function writeAuditLog(opts: {
  actorId: string
  action: string
  targetType?: string
  targetId?: string
  meta?: Record<string, unknown>
  ipAddress?: string
}): Promise<void> {
  try {
    const admin = createServiceClient()
    await admin.from('audit_logs').insert({
      actor_id:    opts.actorId,
      actor_type:  'super_admin',
      action:      opts.action,
      target_type: opts.targetType ?? null,
      target_id:   opts.targetId   ?? null,
      meta:        opts.meta        ?? null,
      ip_address:  opts.ipAddress   ?? null,
    })
  } catch {
    // audit logs must never break the main flow
  }
}
