// ============================================================
// POST /api/account/switch
//
// Switches the calling user's active company.
// The client performs a full page reload after a 200 so that
// all Realtime subscriptions, cached queries, and RLS-scoped
// data are refreshed for the new company.
//
// Body: { account_id: string }
//
// Success: 200 { account_id, name }
// Errors:  400 bad body | 403 not a member | 500 db error
// ============================================================

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { UnauthorizedError, toErrorResponse } from '@/lib/auth/account'

export async function POST(request: Request) {
  try {
    const supabase = await createClient()

    const { data: { user }, error: userErr } = await supabase.auth.getUser()
    if (userErr || !user) throw new UnauthorizedError()

    const body = await request.json().catch(() => null) as { account_id?: unknown } | null
    const targetId = body?.account_id
    if (typeof targetId !== 'string' || !targetId) {
      return NextResponse.json(
        { error: 'account_id is required and must be a string.' },
        { status: 400 }
      )
    }

    // The DB function validates membership, writes active_account_id +
    // syncs the legacy profile columns, and returns the company name.
    // It raises an exception prefixed 'not_member:' if the user doesn't
    // belong to the target company.
    const { data, error } = await supabase.rpc('switch_active_company', {
      p_target_account_id: targetId,
    })

    if (error) {
      if (error.message.includes('not_member')) {
        return NextResponse.json(
          { error: 'You are not a member of that company.' },
          { status: 403 }
        )
      }
      console.error('[POST /api/account/switch] rpc error:', error)
      return NextResponse.json(
        { error: 'Failed to switch company.' },
        { status: 500 }
      )
    }

    return NextResponse.json({ account_id: targetId, name: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
