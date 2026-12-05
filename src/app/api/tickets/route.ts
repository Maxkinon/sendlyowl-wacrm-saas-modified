// ============================================================
// /api/tickets
//
// GET  — list tickets (filterable by status/priority/category,
//        paginated, searchable)
// POST — create a ticket (optionally linked to a conversation)
// ============================================================

import { NextRequest, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { ticketCreated } from '@/lib/events/business'

const VALID_CATEGORIES = ['general', 'billing', 'technical', 'order', 'complaint', 'feature_request']
const VALID_PRIORITIES = ['low', 'medium', 'high', 'urgent']

export async function GET(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { searchParams } = request.nextUrl

    const page = Math.max(0, Number(searchParams.get('page') ?? 0))
    const limit = Math.min(50, Number(searchParams.get('limit') ?? 25))
    const status = searchParams.get('status') ?? ''
    const priority = searchParams.get('priority') ?? ''
    const category = searchParams.get('category') ?? ''
    const search = (searchParams.get('q') ?? '').trim()
    const assigneeId = searchParams.get('assignee') ?? ''

    let query = supabase
      .from('tickets')
      .select(
        `*,
         contact:contacts(id, name, phone),
         assignee:auth.users!tickets_assignee_id_fkey(id),
         messages:ticket_messages(count)`,
        { count: 'exact' }
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .range(page * limit, page * limit + limit - 1)

    if (status) query = query.eq('status', status)
    if (priority) query = query.eq('priority', priority)
    if (category) query = query.eq('category', category)
    if (assigneeId) query = query.eq('assignee_id', assigneeId)
    if (search) query = query.ilike('subject', `%${search}%`)

    const { data, count, error } = await query

    if (error) {
      // The auth.users FK join can fail on some setups — retry without it
      const fallback = await supabase
        .from('tickets')
        .select('*, contact:contacts(id, name, phone), messages:ticket_messages(count)',
          { count: 'exact' })
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .range(page * limit, page * limit + limit - 1)
      if (fallback.error) {
        return NextResponse.json({ error: fallback.error.message }, { status: 500 })
      }
      return NextResponse.json({ data: fallback.data, count: fallback.count, page, limit })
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
      subject,
      description,
      category,
      priority,
      contact_id,
      conversation_id,
    } = body

    if (!subject?.trim()) {
      return NextResponse.json({ error: 'Subject is required' }, { status: 400 })
    }
    if (category && !VALID_CATEGORIES.includes(category)) {
      return NextResponse.json({ error: 'Invalid category' }, { status: 400 })
    }
    if (priority && !VALID_PRIORITIES.includes(priority)) {
      return NextResponse.json({ error: 'Invalid priority' }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('tickets')
      .insert({
        account_id: accountId,
        created_by: userId,
        contact_id: contact_id || null,
        conversation_id: conversation_id || null,
        subject: subject.trim(),
        description: description?.trim() || null,
        category: category || 'general',
        priority: priority || 'medium',
      })
      .select()
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    ticketCreated(accountId, data)

    return NextResponse.json({ data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
