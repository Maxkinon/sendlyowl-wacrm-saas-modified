// ============================================================
// /api/products
//
// GET    — list products (paginated, searchable, filterable)
// POST   — create a product
//
// All queries scoped to the caller's active company (account_id),
// enforced by requireRole + RLS.
// ============================================================

import { NextRequest, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

const PAGE_SIZE_MAX = 100

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { searchParams } = request.nextUrl

    const page = Math.max(0, Number(searchParams.get('page') ?? 0))
    const limit = Math.min(PAGE_SIZE_MAX, Number(searchParams.get('limit') ?? 25))
    const search = (searchParams.get('q') ?? '').trim()
    const category = searchParams.get('category') ?? ''
    const activeOnly = searchParams.get('active') === 'true'

    let query = supabase
      .from('products')
      .select('*', { count: 'exact' })
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .range(page * limit, page * limit + limit - 1)

    if (search) {
      query = query.or(
        `name.ilike.%${search}%,description.ilike.%${search}%,sku.ilike.%${search}%`
      )
    }
    if (category) query = query.eq('category', category)
    if (activeOnly) query = query.eq('is_active', true)

    const { data, count, error } = await query

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ data, count, page, limit })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const body = await request.json()
    const {
      name,
      description,
      sku,
      price,
      currency,
      stock,
      category,
      image_url,
    } = body

    if (!name?.trim()) {
      return NextResponse.json({ error: 'Product name is required' }, { status: 400 })
    }

    // ── Plan limit check ─────────────────────────────────
    // The plan's max_products limit is pooled across the organization.
    const { data: account } = await supabase
      .from('accounts')
      .select('organization_id')
      .eq('id', accountId)
      .maybeSingle()

    let maxProducts = 50 // fallback default
    let orgId: string | null = null
    if (account?.organization_id) {
      orgId = account.organization_id
      const { data: org } = await supabase
        .from('organizations')
        .select('plan_id')
        .eq('id', orgId)
        .maybeSingle()
      if (org?.plan_id) {
        const { data: plan } = await supabase
          .from('plans')
          .select('max_products')
          .eq('id', org.plan_id)
          .maybeSingle()
        if (typeof plan?.max_products === 'number' && plan.max_products > 0) {
          maxProducts = plan.max_products
        }
      }
    }

    // Count existing products across the whole organization
    let existing: number | null = null
    if (orgId) {
      const { count } = await supabase
        .from('products')
        .select('id', { count: 'exact', head: true })
        .in(
          'account_id',
          (await supabase
            .from('accounts')
            .select('id')
            .eq('organization_id', orgId)
          ).data?.map((a: { id: string }) => a.id) ?? [accountId]
        )
      existing = count
    } else {
      const { count } = await supabase
        .from('products')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
      existing = count
    }

    if ((existing ?? 0) >= maxProducts) {
      return NextResponse.json(
        { error: 'Product limit reached for this plan. Upgrade to add more.' },
        { status: 403 }
      )
    }

    const { data, error } = await supabase
      .from('products')
      .insert({
        account_id: accountId,
        created_by: userId,
        name: name.trim(),
        description: description?.trim() || null,
        sku: sku?.trim() || null,
        price: typeof price === 'number' ? price : 0,
        currency: currency || 'USD',
        stock: typeof stock === 'number' ? Math.max(0, Math.floor(stock)) : 0,
        category: category?.trim() || null,
        image_url: image_url?.trim() || null,
      })
      .select()
      .single()

    if (error) {
      // Unique SKU violation
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'A product with this SKU already exists' },
          { status: 409 }
        )
      }
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
