// ============================================================
// send.ts — outbound dispatch for Instagram + Messenger
//
// Both use the same Graph API Send API shape:
//   POST /v21.0/{external_id or PSID}/messages
//   { recipient: { id }, message: { text } }
//
// The 24h window applies to Instagram too (standard messaging);
// Messenger allows 24h standard messaging + message tags.
// We enforce 24h at the conversation layer, same as WhatsApp.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import type { ChannelRow, ChannelSendResult, ChannelType } from './types'

const API_VERSION = process.env.NEXT_PUBLIC_FACEBOOK_API_VERSION ?? 'v21.0'
const GRAPH = `https://graph.facebook.com/${API_VERSION}`

/**
 * Send a text message to a customer over an Instagram/Messenger
 * channel. `psid` is the customer's page-scoped id (Instagram: IG-scoped
 * user id) — resolved at webhook time and stored on the contact.
 */
export async function sendChannelTextMessage(
  channel: ChannelRow,
  psid: string,
  text: string
): Promise<ChannelSendResult> {
  const accessToken = decrypt(channel.access_token)

  // Instagram uses /ig/{ig_id}/messages with recipient { id };
  // Messenger uses /me/messages with recipient { id }. The
  // Messenger page id goes in the URL via `me` + page token.
  const url =
    channel.channel_type === 'instagram'
      ? `${GRAPH}/${channel.external_id}/messages`
      : `${GRAPH}/me/messages`

  const body: Record<string, unknown> =
    channel.channel_type === 'instagram'
      ? {
          recipient: { id: psid },
          message: { text },
        }
      : {
          recipient: { id: psid },
          message: { text },
          // Required by the Messenger platform
          messaging_type: 'RESPONSE',
        }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const err = await res.text()
    throw new Error(
      `[channel-send:${channel.channel_type}] ${res.status} ${err.slice(0, 300)}`
    )
  }

  const json = (await res.json()) as { message_id: string }
  return { messageId: json.message_id }
}

/**
 * Load the active channel row for an account + type.
 * Returns null when the channel isn't connected.
 */
export async function loadChannel(
  db: SupabaseClient,
  accountId: string,
  type: ChannelType
): Promise<ChannelRow | null> {
  if (type === 'whatsapp') return null // WhatsApp lives in whatsapp_config
  const { data } = await db
    .from('channels')
    .select('*')
    .eq('account_id', accountId)
    .eq('channel_type', type)
    .eq('status', 'connected')
    .maybeSingle()
  return (data as ChannelRow) ?? null
}
