// ============================================================
// coexistence-webhook.ts
//
// Handlers for Meta's coexistence-specific webhook fields:
//
//   smb_app_state_sync  — Business App activity heartbeat.
//     Tells us the number is still being used in the Business
//     App. We stamp business_app_last_active_at so the UI can
//     warn if 14 days pass without activity.
//
//   smb_message_echoes  — Copy of messages sent from the
//     Business App. We write them into the Sendly inbox so
//     agents see the full thread regardless of which tool
//     the message was sent from.
//
// Meta webhook reference:
//   https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/components
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizePhone, isValidE164 } from './phone-utils'
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe'

// -----------------------------------------------------------------
// Field name constants
// -----------------------------------------------------------------

export const COEXISTENCE_WEBHOOK_FIELDS = [
  'smb_app_state_sync',
  'smb_message_echoes',
] as const

export type CoexistenceWebhookField = typeof COEXISTENCE_WEBHOOK_FIELDS[number]

export function isCoexistenceWebhookField(field: string): field is CoexistenceWebhookField {
  return (COEXISTENCE_WEBHOOK_FIELDS as readonly string[]).includes(field)
}

// -----------------------------------------------------------------
// smb_app_state_sync
// -----------------------------------------------------------------

interface SmbAppStateSyncValue {
  phone_number_id?: string
  event?: string    // e.g. 'app_active', 'app_inactive'
  timestamp?: string
}

/**
 * Handle a `smb_app_state_sync` webhook change.
 * Stamps `business_app_last_active_at` on the matching config row.
 */
export async function handleSmbAppStateSync(
  value: SmbAppStateSyncValue,
  db: SupabaseClient
): Promise<void> {
  const phoneNumberId = value.phone_number_id
  if (!phoneNumberId) {
    console.warn('[coexistence] smb_app_state_sync missing phone_number_id')
    return
  }

  const now = new Date().toISOString()

  const { error } = await db
    .from('whatsapp_config')
    .update({ business_app_last_active_at: now })
    .eq('phone_number_id', phoneNumberId)
    .eq('is_coexistence', true)

  if (error) {
    console.error('[coexistence] smb_app_state_sync update failed:', error.message)
    return
  }

  console.log(
    `[coexistence] Business App active on ${phoneNumberId}`,
    value.event ? `(event: ${value.event})` : ''
  )
}

// -----------------------------------------------------------------
// smb_message_echoes
// -----------------------------------------------------------------

interface SmbMessageEchoContact {
  profile?: { name?: string }
  wa_id?: string
}

interface SmbMessageEchoMessage {
  id: string               // wamid
  from: string             // phone_number_id of the Business number
  to?: string              // recipient wa_id (customer)
  timestamp: string        // unix seconds
  type: string             // text | image | …
  text?: { body: string }
  context?: { from?: string; id?: string }
}

interface SmbMessageEchoValue {
  metadata?: { phone_number_id?: string }
  contacts?: SmbMessageEchoContact[]
  messages?: SmbMessageEchoMessage[]
}

/**
 * Handle a `smb_message_echoes` webhook change.
 *
 * These are copies of messages the user sent from the Business App.
 * We store them as outbound messages in the Sendly inbox so the
 * full conversation thread is visible to CRM agents.
 */
export async function handleSmbMessageEchoes(
  value: SmbMessageEchoValue,
  db: SupabaseClient
): Promise<void> {
  const phoneNumberId = value.metadata?.phone_number_id
  if (!phoneNumberId) return

  const messages = value.messages ?? []
  const contacts = value.contacts ?? []
  if (messages.length === 0) return

  // Look up the config (and account/user) for this phone number
  const { data: config, error: cfgErr } = await db
    .from('whatsapp_config')
    .select('account_id, user_id, is_coexistence')
    .eq('phone_number_id', phoneNumberId)
    .eq('is_coexistence', true)
    .maybeSingle()

  if (cfgErr || !config) {
    // This number isn't in coexistence mode — ignore silently
    return
  }

  const { account_id: accountId, user_id: ownerUserId } = config

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    const metaContact = contacts[i] ?? contacts[0]

    // The echo's `to` field is the customer's wa_id
    const customerWaId = msg.to
    if (!customerWaId) continue

    const phone = `+${normalizePhone(customerWaId)}`
    if (!isValidE164(phone)) continue

    const customerName =
      metaContact?.profile?.name?.trim() ||
      null

    try {
      // Find or create contact
      const existing = await findExistingContact(db, accountId, phone)
      let contactId: string

      if (existing) {
        contactId = existing.id
        // Backfill name if we now have one
        if (!existing.name && customerName) {
          await db
            .from('contacts')
            .update({ name: customerName })
            .eq('id', contactId)
            .eq('account_id', accountId)
        }
      } else {
        const { data: inserted, error: insertErr } = await db
          .from('contacts')
          .insert({
            account_id: accountId,
            user_id: ownerUserId,
            phone,
            name: customerName ?? phone,
            wa_user_id: customerWaId,
          })
          .select('id')
          .single()

        if (insertErr) {
          if (isUniqueViolation(insertErr)) {
            // Race: another handler created it first
            const retry = await findExistingContact(db, accountId, phone)
            if (!retry) continue
            contactId = retry.id
          } else {
            console.error('[coexistence] echo contact insert failed:', insertErr.message)
            continue
          }
        } else {
          contactId = inserted.id
        }
      }

      // Find or create conversation
      const { data: convRows } = await db
        .from('conversations')
        .select('id')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: true })
        .limit(1)

      let conversationId: string

      if (convRows && convRows.length > 0) {
        conversationId = convRows[0].id
      } else {
        const { data: newConv, error: convErr } = await db
          .from('conversations')
          .insert({
            account_id: accountId,
            user_id: ownerUserId,
            contact_id: contactId,
            status: 'open',
          })
          .select('id')
          .single()

        if (convErr) {
          if (isUniqueViolation(convErr)) {
            const { data: retry } = await db
              .from('conversations')
              .select('id')
              .eq('account_id', accountId)
              .eq('contact_id', contactId)
              .order('created_at', { ascending: true })
              .limit(1)
            if (!retry || retry.length === 0) continue
            conversationId = retry[0].id
          } else {
            console.error('[coexistence] echo conversation insert failed:', convErr.message)
            continue
          }
        } else {
          conversationId = newConv.id
        }
      }

      // Store message as outbound echo (direction = 'outbound')
      const sentAt = new Date(parseInt(msg.timestamp, 10) * 1000).toISOString()
      const { error: msgErr } = await db
        .from('messages')
        .upsert(
          {
            conversation_id: conversationId,
            message_id: msg.id,
            content_text: msg.text?.body ?? null,
            message_type: msg.type === 'text' ? 'text' : msg.type,
            direction: 'outbound',
            status: 'delivered',
            sent_at: sentAt,
            created_at: sentAt,
            // Mark as a Business App echo so the UI can render a badge
            metadata: { source: 'business_app_echo' },
          },
          { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }
        )

      if (msgErr) {
        console.error('[coexistence] echo message upsert failed:', msgErr.message)
      }
    } catch (err) {
      console.error('[coexistence] echo processing error:', err)
    }
  }
}
