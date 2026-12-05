// ============================================================
// /api/channels/webhook
//
// Unified Instagram DM + Facebook Messenger webhook.
//
// GET  — Meta subscription handshake (hub.challenge)
// POST — inbound messages, echoes of our sends, deliveries
//
// Both platforms use the same payload shape:
//   { object: 'instagram' | 'page',
//     entry: [ { id, time, messaging: [ { sender, recipient,
//       timestamp, message } ] } ] }
//
// Routing: entry.id matches channels.external_id (IG account id
// or Page id) → the owning company. Signature is verified with the
// same META_APP_SECRET (both are Meta apps).
// ============================================================

import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { verifyMetaWebhookSignature } from '@/lib/whatsapp/webhook-signature'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import { verifyTokenMatches } from '@/lib/whatsapp/webhook-signature'
import { isUniqueViolation } from '@/lib/contacts/dedupe'
import type { InboundChannelMessage, ChannelType } from '@/lib/channels/types'

export const maxDuration = 60

let _admin: ReturnType<typeof createClient> | null = null
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function db(): any {
  if (!_admin) {
    _admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
  }
  return _admin
}

// ── GET: handshake ─────────────────────────────────────────

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const mode = searchParams.get('hub.mode')
  const verifyToken = searchParams.get('hub.verify_token')
  const challenge = searchParams.get('hub.challenge')

  if (mode !== 'subscribe' || !verifyToken || !challenge) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }

  // Find any channel whose verify_token matches
  const { data: channels } = await db()
    .from('channels')
    .select('id, verify_token')
    .eq('status', 'connected')

  for (const ch of channels ?? []) {
    try {
      // verify_token is stored encrypted
      if (verifyTokenMatches(decrypt(ch.verify_token), verifyToken)) {
        return new Response(challenge, {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        })
      }
    } catch {
      // corrupted token — keep checking
    }
  }

  return NextResponse.json({ error: 'Verification token mismatch' }, { status: 403 })
}

// ── POST: inbound events ───────────────────────────────────

interface MessagingEvent {
  sender?: { id: string }
  recipient?: { id: string }
  timestamp?: number
  message?: {
    mid: string
    text?: string
    attachments?: { type: string; payload?: { url?: string } }[]
    is_echo?: boolean
  }
  delivery?: { mids?: string[] }
  read?: { mid?: string }
}

interface WebhookBody {
  object?: string
  entry?: {
    id: string
    time?: number
    messaging?: MessagingEvent[]
  }[]
}

export async function POST(request: Request) {
  const rawBody = await readCappedBody(request)
  if (rawBody === null) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }

  const signature = request.headers.get('x-hub-signature-256')
  if (!verifyMetaWebhookSignature(rawBody, signature)) {
    console.warn('[channels-webhook] rejected request with invalid signature')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: WebhookBody
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  after(async () => {
    try {
      await processWebhook(body)
    } catch (error) {
      console.error('[channels-webhook] processing error:', error)
    }
  })

  return NextResponse.json({ status: 'received' }, { status: 200 })
}

// ── Processing ──────────────────────────────────────────────

async function processWebhook(body: WebhookBody) {
  if (!body.entry) return

  for (const entry of body.entry) {
    if (!entry.messaging?.length) continue

    // Resolve the channel by external id (IG id or Page id)
    const { data: channel } = await db()
      .from('channels')
      .select('*')
      .eq('external_id', entry.id)
      .eq('status', 'connected')
      .maybeSingle()

    if (!channel) {
      console.warn(`[channels-webhook] no channel for external_id ${entry.id}`)
      continue
    }

    const channelType: ChannelType =
      channel.channel_type === 'instagram' ? 'instagram' : 'messenger'
    const accountId = channel.account_id
    const ownerUserId = channel.created_by

    // Stamp last activity
    void db()
      .from('channels')
      .update({ last_webhook_at: new Date().toISOString() })
      .eq('id', channel.id)

    for (const ev of entry.messaging) {
      // Echoes of our own sends — record as outbound
      if (ev.message?.is_echo) {
        await recordEcho(channelType, accountId, ev)
        continue
      }

      // Delivery / read receipts — update message status
      if (ev.delivery || ev.read) {
        continue // status updates: light-touch for v1
      }

      // Inbound customer message
      if (ev.sender?.id && ev.message?.mid) {
        const attachment = ev.message.attachments?.[0]
        const inbound: InboundChannelMessage = {
          channelType,
          externalId: ev.sender.id,
          displayName: null,
          messageId: ev.message.mid,
          timestamp: String(Math.floor((ev.timestamp ?? Date.now()) / 1000)),
          text: ev.message.text ?? null,
          mediaUrl: attachment?.payload?.url ?? null,
          mediaType: mapAttachmentType(attachment?.type ?? null),
        }
        await processInboundMessage(inbound, accountId, ownerUserId, channel.id)
      }
    }
  }
}

function mapAttachmentType(
  t: string | null
): 'image' | 'video' | 'audio' | 'file' | null {
  switch (t) {
    case 'image': return 'image'
    case 'video': return 'video'
    case 'audio': return 'audio'
    case 'file':  return 'file'
    default:      return null
  }
}

/**
 * Find-or-create the contact by channel identity, find-or-create
 * the conversation, insert the message. All idempotent.
 */
async function processInboundMessage(
  msg: InboundChannelMessage,
  accountId: string,
  ownerUserId: string | null,
  channelId: string
) {
  const client = db()

  // 1. Contact by (account, channel, external_id)
  let contactId: string | null = null
  const { data: contact } = await client
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .eq('channel_type', msg.channelType)
    .eq('external_id', msg.externalId)
    .maybeSingle()
  contactId = (contact as { id: string } | null)?.id ?? null
  if (!contactId) {
    const { data: created, error } = await client
      .from('contacts')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        phone: null,
        name: msg.displayName ?? `${msg.channelType}:${msg.externalId.slice(-6)}`,
        channel_type: msg.channelType,
        external_id: msg.externalId,
      })
      .select('id')
      .single()
    if (error) {
      if (isUniqueViolation(error)) {
        const { data: retry } = await client
          .from('contacts')
          .select('id')
          .eq('account_id', accountId)
          .eq('channel_type', msg.channelType)
          .eq('external_id', msg.externalId)
          .maybeSingle()
        contactId = (retry as { id: string } | null)?.id ?? null
      } else {
        console.error('[channels-webhook] contact insert failed:', error.message)
        return
      }
    } else {
      contactId = (created as { id: string }).id
    }
  }
  if (!contactId) return

  // 2. Conversation
  let conversationId: string | null = null
  const { data: conv } = await client
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true })
    .limit(1)
  conversationId = (conv as { id: string }[] | null)?.[0]?.id ?? null

  if (!conversationId) {
    const { data: created, error } = await client
      .from('conversations')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        contact_id: contactId,
        status: 'open',
        channel_type: msg.channelType,
        channel_id: channelId,
      })
      .select('id')
      .single()
    if (error) {
      if (isUniqueViolation(error)) {
        const { data: retry } = await client
          .from('conversations')
          .select('id')
          .eq('account_id', accountId)
          .eq('contact_id', contactId)
          .order('created_at', { ascending: true })
          .limit(1)
        conversationId = (retry as { id: string }[] | null)?.[0]?.id ?? null
      } else {
        console.error('[channels-webhook] conversation insert failed:', error.message)
        return
      }
    } else {
      conversationId = (created as { id: string }).id
    }
  }
  if (!conversationId) return

  // 3. Message (idempotent on message_id)
  const sentAt = new Date(Number(msg.timestamp) * 1000).toISOString()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: msgErr } = await (client.from('messages') as any)
    .upsert(
      {
        conversation_id: conversationId,
        message_id: msg.messageId,
        sender_type: 'customer',
        content_type: msg.text
          ? 'text'
          : msg.mediaType === 'image'
            ? 'image'
            : msg.mediaType === 'video'
              ? 'video'
              : msg.mediaType === 'audio'
                ? 'audio'
                : 'document',
        content_text: msg.text,
        media_url: msg.mediaUrl,
        status: 'delivered',
        channel_type: msg.channelType,
        created_at: sentAt,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }
    )

  if (msgErr) {
    console.error('[channels-webhook] message insert failed:', msgErr.message)
    return
  }

  // 4. Bump conversation last-message + unread + 24h session window
  await (client.rpc as (name: string, args: Record<string, unknown>) => Promise<unknown>)(
    'bump_conversation_on_inbound',
    {
      p_conversation_id: conversationId,
      p_last_message_text: msg.text ?? (msg.mediaType ? `[${msg.mediaType}]` : ''),
    }
  )
}

/** Record an echo (our outbound send) as an agent-sent message. */
async function recordEcho(
  channelType: ChannelType,
  accountId: string,
  ev: MessagingEvent
) {
  if (!ev.message?.mid || !ev.recipient?.id) return
  const client = db()

  const { data: contact } = await client
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .eq('channel_type', channelType)
    .eq('external_id', ev.recipient.id)
    .maybeSingle()
  if (!(contact as { id: string } | null)?.id) return
  const contactId = (contact as { id: string }).id

  const { data: conv } = await client
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true })
    .limit(1)
  const conversationId = (conv as { id: string }[] | null)?.[0]?.id
  if (!conversationId) return

  const sentAt = new Date(ev.timestamp ?? Date.now()).toISOString()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (client.from('messages') as any)
    .upsert(
      {
        conversation_id: conversationId,
        message_id: ev.message.mid,
        sender_type: 'agent',
        content_type: 'text',
        content_text: ev.message.text ?? null,
        status: 'sent',
        channel_type: channelType,
        created_at: sentAt,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }
    )
}
