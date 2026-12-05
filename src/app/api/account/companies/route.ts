// ============================================================
// /api/account/companies
//
//   GET  — list all companies the caller belongs to, with their
//          active_account_id flagged.
//   POST — create a new company inside the caller's organization
//          (plan limit enforced; owner only).
// ============================================================

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getCurrentAccount, requireRole, toErrorResponse, UnauthorizedError } from '@/lib/auth/account'

const MAX_NAME_LEN = 80

// ── GET ────────────────────────────────────────────────────
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: userErr } = await supabase.auth.getUser()
    if (userErr || !user) throw new UnauthorizedError()

    // Load the caller's active_account_id so we can flag it
    const { data: profile } = await supabase
      .from('profiles')
      .select('active_account_id')
      .eq('user_id', user.id)
      .maybeSingle()

    // Fetch all companies the user is a member of via the
    // account_memberships table, joining the account name and org id.
    const { data: memberships, error: memErr } = await supabase
      .from('account_memberships')
      .select(`
        account_id,
        role,
        joined_at,
        accounts (
          id,
          name,
          organization_id,
          default_currency
        )
      `)
      .eq('user_id', user.id)
      .order('joined_at', { ascending: true })

    if (memErr) {
      console.error('[GET /api/account/companies] memberships error:', memErr)
      return NextResponse.json({ error: 'Failed to load companies.' }, { status: 500 })
    }

    const companies = (memberships ?? []).map((m) => {
      // PostgREST returns a single object for a !inner or a many-to-one
      // relationship, but the TypeScript inference treats it as an array
      // when using the generic client.  Normalise defensively.
      const rawAcc = m.accounts
      const acc = Array.isArray(rawAcc) ? rawAcc[0] : rawAcc as {
        id: string; name: string; organization_id: string; default_currency: string
      } | null
      return {
        id:               m.account_id,
        name:             acc?.name ?? '',
        organization_id:  acc?.organization_id ?? null,
        default_currency: acc?.default_currency ?? 'USD',
        is_active:        m.account_id === profile?.active_account_id,
        role:             m.role,
        joined_at:        m.joined_at,
      }
    })

    return NextResponse.json({ companies })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// ── POST ───────────────────────────────────────────────────
export async function POST(request: Request) {
  try {
    // Only owners can create new companies inside their organization.
    const ctx = await requireRole('owner')

    const body = await request.json().catch(() => null) as { name?: unknown } | null
    const rawName = body?.name
    if (typeof rawName !== 'string') {
      return NextResponse.json({ error: 'name is required.' }, { status: 400 })
    }
    const name = rawName.trim()
    if (!name) {
      return NextResponse.json({ error: 'name must not be empty.' }, { status: 400 })
    }
    if (name.length > MAX_NAME_LEN) {
      return NextResponse.json(
        { error: `name must be ${MAX_NAME_LEN} characters or fewer.` },
        { status: 400 }
      )
    }

    // Resolve organization_id from the caller's current account
    const { data: currentAccount, error: accErr } = await ctx.supabase
      .from('accounts')
      .select('organization_id')
      .eq('id', ctx.accountId)
      .maybeSingle()

    if (accErr || !currentAccount?.organization_id) {
      return NextResponse.json({ error: 'Could not resolve organization.' }, { status: 500 })
    }

    const orgId = currentAccount.organization_id

    // ── Plan limit check ─────────────────────────────────
    // Count how many companies already exist in this organization
    const { count, error: countErr } = await ctx.supabase
      .from('accounts')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', orgId)

    if (countErr) {
      console.error('[POST /api/account/companies] count error:', countErr)
      return NextResponse.json({ error: 'Failed to check company limit.' }, { status: 500 })
    }

    const { data: org, error: orgErr } = await ctx.supabase
      .from('organizations')
      .select('max_companies')
      .eq('id', orgId)
      .maybeSingle()

    if (orgErr || !org) {
      return NextResponse.json({ error: 'Could not load organization.' }, { status: 500 })
    }

    if ((count ?? 0) >= org.max_companies) {
      return NextResponse.json(
        {
          error: 'plan_limit',
          message: `Your plan allows up to ${org.max_companies} ${org.max_companies === 1 ? 'company' : 'companies'}. Upgrade to add more.`,
          max_companies: org.max_companies,
          current_count: count,
        },
        { status: 403 }
      )
    }

    // ── Create the company ───────────────────────────────
    const { data: newAccount, error: createErr } = await ctx.supabase
      .from('accounts')
      .insert({
        name,
        owner_user_id:   ctx.userId,
        organization_id: orgId,
      })
      .select('id, name, organization_id, default_currency')
      .single()

    if (createErr || !newAccount) {
      console.error('[POST /api/account/companies] create error:', createErr)
      return NextResponse.json({ error: 'Failed to create company.' }, { status: 500 })
    }

    // Add the creator as owner of the new company
    const { error: memErr } = await ctx.supabase
      .from('account_memberships')
      .insert({
        user_id:    ctx.userId,
        account_id: newAccount.id,
        role:       'owner',
      })

    if (memErr) {
      console.error('[POST /api/account/companies] membership error:', memErr)
      // Company was created — don't fail the whole request; log and continue.
    }

    return NextResponse.json({ company: newAccount }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
