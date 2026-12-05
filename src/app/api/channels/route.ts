// ============================================================
// /api/channels
//
// GET    — list this company's channels with connection status
// POST   — connect (or replace) an Instagram/Messenger channel
// DELETE — disconnect a channel (by ?type=instagram|messenger)
//
// The access token arrives from the tenant's manual Meta app
// setup (Page token with pages_messaging / instagram_basic +
// instagram_manage_messages scopes). A future Embedded Signup
// flow can post here with the same shape.
// ============================================================

import { NextRequest, NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { encrypt } from '@/lib/whatsapp/encryption'
import { isChannelType, type ChannelType } from '@/lib/channels/types'
import { randomBytes } from 'node:crypto'

const API_VERSION = process.env.NEXT_PUBLIC_FACEBOOK_API_VERSION ?? 'v21.0'
const GRAPH = `https://graph.facebook.com/${API_VERSION}`

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('viewer')

    const { data, error } = await supabase
      .from('channels')
      .select('id, channel_type, external_id, display_name, status, last_webhook_at, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })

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
    const { supabase, accountId, userId } = await requireRole('admin')
    const body = await request.json()

    const { channel_type, access_token, external_id } = body

    // Validate inputs
    if (!channel_type || !isChannelType(channel_type) || channel_type === 'whatsapp') {
      return NextResponse.json(
        { error: 'channel_type must be "instagram" or "messenger"' },
        { status: 400 }
      )
    }
    const type = channel_type as ChannelType
    if (!access_token?.trim()) {
      return NextResponse.json({ error: 'access_token is required' }, { status: 400 })
    }
    if (!external_id?.trim()) {
      return NextResponse.json(
        {
          error:
            type === 'instagram'
              ? 'Instagram account id is required (find it in Meta → your IG professional account settings)'
              : 'Facebook Page id is required (find it in Meta → Page → About)',
        },
        { status: 400 }
      )
    }

    // Verify the token against the Graph API before saving
    const meRes = await fetch(
      `${GRAPH}/${external_id.trim()}?fields=id,name,username&access_token=${encodeURIComponent(access_token.trim())}`
    )
    if (!meRes.ok) {
      const errBody = await meRes.text()
      return NextResponse.json(
        {
          error: 'The Graph API rejected this token/id pair.',
          details: errBody.slice(0, 300),
        },
        { status: 400 }
      )
    }
    const me = (await meRes.json()) as { id: string; name?: string; username?: string }

    // Generate a verify token for the webhook subscription
    const verifyToken = randomBytes(24).toString('hex')

    // Upsert: one channel per (account, type)
    const { data, error } = await supabase
      .from('channels')
      .upsert(
        {
          account_id: accountId,
          created_by: userId,
          channel_type: type,
          external_id: me.id,
          display_name: me.username ?? me.name ?? null,
          access_token: encrypt(access_token.trim()),
          verify_token: encrypt(verifyToken),
          status: 'connected',
          last_webhook_at: null,
        },
        { onConflict: 'account_id,channel_type' }
      )
      .select('id, channel_type, external_id, display_name, status')
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // Return the webhook details the user needs in the Meta App dashboard
    const origin = request.nextUrl.origin
    return NextResponse.json({
      data: { ...data },
      webhook_url: `${origin}/api/channels/webhook`,
      verify_token: verifyToken,
      setup_instructions:
        type === 'instagram'
          ? 'In your Meta App → Instagram → Configure webhooks, set the Webhook URL and Verify Token, then subscribe to the "messages" field.'
          : 'In your Meta App → Messenger → Configure webhooks, set the Webhook URL and Verify Token, then subscribe to the "messages" field.',
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const type = request.nextUrl.searchParams.get('type') ?? ''

    if (!isChannelType(type) || type === 'whatsapp') {
      return NextResponse.json({ error: 'Invalid channel type' }, { status: 400 })
    }

    const { error } = await supabase
      .from('channels')
      .delete()
      .eq('account_id', accountId)
      .eq('channel_type', type)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
