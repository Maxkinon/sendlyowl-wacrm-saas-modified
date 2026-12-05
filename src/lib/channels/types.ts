// ============================================================
// types.ts — the channel abstraction
//
// One internal message format for every channel. WhatsApp keeps
// its existing pipeline (whatsapp_config, send-message.ts); these
// types are the neutral contract the inbox, webhook, and future
// channels speak.
// ============================================================

export type ChannelType = 'whatsapp' | 'instagram' | 'messenger'

export const CHANNEL_TYPES: readonly ChannelType[] = [
  'whatsapp',
  'instagram',
  'messenger',
] as const

export function isChannelType(v: string): v is ChannelType {
  return (CHANNEL_TYPES as readonly string[]).includes(v)
}

export function channelLabel(type: ChannelType): string {
  switch (type) {
    case 'whatsapp':  return 'WhatsApp'
    case 'instagram': return 'Instagram'
    case 'messenger': return 'Messenger'
  }
}

/** A row from the `channels` table (non-WhatsApp channels). */
export interface ChannelRow {
  id: string
  account_id: string
  channel_type: 'instagram' | 'messenger'
  external_id: string
  display_name: string | null
  access_token: string // encrypted
  verify_token: string
  status: 'connected' | 'disconnected'
  last_webhook_at: string | null
}

/** Normalized inbound message from any channel webhook. */
export interface InboundChannelMessage {
  channelType: ChannelType
  /** The customer's identity on the channel (PSID / IG-scoped id). */
  externalId: string
  /** Best display name the payload carries, if any. */
  displayName: string | null
  /** Platform message id (dedup key). */
  messageId: string
  /** unix seconds */
  timestamp: string
  text: string | null
  /** Attachment URL if the message is media (image/video/audio/file). */
  mediaUrl: string | null
  mediaType: 'image' | 'video' | 'audio' | 'file' | null
}

/** Result of delivering to a channel. */
export interface ChannelSendResult {
  messageId: string
}
