// GET /api/admin/tenants/[id] — full org detail with companies + users
import { NextRequest, NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/lib/admin/require-super-admin'
import { createServiceClient } from '@/lib/supabase/service'

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireSuperAdmin()
  } catch (res) {
    return res as Response
  }

  const { id } = await params
  const db = createServiceClient()

  const [org, companies, subscription] = await Promise.all([
    db.from('organizations')
      .select('*')
      .eq('id', id)
      .maybeSingle(),

    db.from('accounts')
      .select(`
        id, name, created_at,
        whatsapp_config:whatsapp_config(status, phone_number_id, is_coexistence),
        members:account_memberships(count)
      `)
      .eq('organization_id', id)
      .order('created_at', { ascending: true }),

    db.from('subscriptions')
      .select('*')
      .eq('organization_id', id)
      .maybeSingle(),
  ])

  if (!org.data) {
    return NextResponse.json({ error: 'Organization not found' }, { status: 404 })
  }

  return NextResponse.json({
    organization: org.data,
    companies:    companies.data ?? [],
    subscription: subscription.data,
  })
}
