// ============================================================
// /api/support/tickets
//
// Level 1 support: a tenant raises a ticket to the Sendly team.
//
// GET  — list this organization's platform tickets
// POST — create a new platform ticket
// ============================================================

import { NextRequest, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('viewer')

    // Resolve the org this company belongs to
    const { data: account } = await supabase
      .from('accounts')
      .select('organization_id')
      .eq('id', accountId)
      .maybeSingle()

    if (!account?.organization_id) {
      return NextResponse.json({ data: [], count: 0 })
    }

    const { data, error } = await supabase
      .from('platform_tickets')
      .select('*')
      .eq('organization_id', account.organization_id)
      .order('created_at', { ascending: false })
      .limit(50)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ data: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const body = await request.json()

    const { subject, description, category, priority } = body

    if (!subject?.trim() || !description?.trim()) {
      return NextResponse.json(
        { error: 'Subject and description are required' },
        { status: 400 }
      )
    }

    const { data: account } = await supabase
      .from('accounts')
      .select('organization_id')
      .eq('id', accountId)
      .maybeSingle()

    if (!account?.organization_id) {
      return NextResponse.json(
        { error: 'Could not resolve your organization.' },
        { status: 500 }
      )
    }

    const { data, error } = await supabase
      .from('platform_tickets')
      .insert({
        organization_id: account.organization_id,
        created_by: userId,
        subject: subject.trim(),
        description: description.trim(),
        category: category || 'general',
        priority: priority || 'medium',
      })
      .select()
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
