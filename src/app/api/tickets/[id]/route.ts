// ============================================================
// /api/tickets/[id]
//
// GET    — ticket detail with messages
// PATCH  — update status / priority / assignee
// POST   — add a reply or internal note (via ?action=reply)
// DELETE — remove (admins)
// ============================================================

import { NextRequest, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { emitWebhookEvent } from '@/lib/webhooks/emit'

const VALID_STATUSES = ['open', 'pending', 'resolved', 'closed']
const VALID_PRIORITIES = ['low', 'medium', 'high', 'urgent']

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { id } = await params

    const { data, error } = await supabase
      .from('tickets')
      .select('*, contact:contacts(id, name, phone), messages:ticket_messages(*)')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    if (!data) {
      return NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
    }

    return NextResponse.json({ data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { id } = await params
    const body = await request.json()

    const updates: Record<string, unknown> = {}
    if (body.status) {
      if (!VALID_STATUSES.includes(body.status)) {
        return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
      }
      updates.status = body.status
      if (body.status === 'resolved' || body.status === 'closed') {
        updates.resolved_at = new Date().toISOString()
      } else {
        updates.resolved_at = null
      }
    }
    if (body.priority) {
      if (!VALID_PRIORITIES.includes(body.priority)) {
        return NextResponse.json({ error: 'Invalid priority' }, { status: 400 })
      }
      updates.priority = body.priority
    }
    if (body.assignee_id !== undefined) {
      updates.assignee_id = body.assignee_id || null
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('tickets')
      .update(updates)
      .eq('id', id)
      .eq('account_id', accountId)
      .select()
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    if (!data) {
      return NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
    }

    emitWebhookEvent(accountId, 'ticket.updated', data)

    return NextResponse.json({ data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// POST — add a reply or internal note
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const { id } = await params
    const body = await request.json()

    const { body: messageBody, is_internal } = body

    if (!messageBody?.trim()) {
      return NextResponse.json({ error: 'Message body is required' }, { status: 400 })
    }

    // Verify the ticket belongs to this account first
    const { data: ticket } = await supabase
      .from('tickets')
      .select('id')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()

    if (!ticket) {
      return NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
    }

    const { data, error } = await supabase
      .from('ticket_messages')
      .insert({
        ticket_id: id,
        account_id: accountId,
        author_id: userId,
        body: messageBody.trim(),
        is_internal: is_internal === true,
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

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { id } = await params

    const { error } = await supabase
      .from('tickets')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
