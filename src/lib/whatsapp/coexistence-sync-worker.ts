// ============================================================
// coexistence-sync-worker.ts
//
// Processes one business_app_sync_job: calls Meta's SMB APIs
// to pull contacts and/or history from the Business App into the
// Sendly database.
//
// Called by GET /api/whatsapp/business-app-sync/cron for each
// claimed job.
//
// Meta SMB API reference:
//   https://developers.facebook.com/docs/whatsapp/cloud-api/reference/smb-apis
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from './encryption'
import { normalizePhone, isValidE164 } from './phone-utils'
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe'

// Max contacts / messages to fetch per sync job to keep runtime
// within the cron endpoint's maxDuration.
const CONTACTS_PAGE_SIZE = 200
const HISTORY_PAGE_SIZE = 100
const META_API_VERSION = process.env.NEXT_PUBLIC_FACEBOOK_API_VERSION ?? 'v21.0'
const META_GRAPH = `https://graph.facebook.com/${META_API_VERSION}`

// -----------------------------------------------------------------
// Types
// -----------------------------------------------------------------

export interface SyncJob {
  id: string
  whatsapp_config_id: string
  account_id: string
  sync_type: 'contacts' | 'history' | 'full'
  status: string
  metadata: Record<string, unknown>
}

interface MetaSmbContact {
  wa_id: string          // digits-only WhatsApp ID (phone)
  name?: string
  phone?: string
}

interface MetaSmbMessage {
  id: string             // wamid
  from: string           // wa_id of sender
  to: string             // wa_id of recipient
  timestamp: string      // unix seconds as string
  type: string           // text | image | …
  text?: { body: string }
  direction: 'inbound' | 'outbound'
}

// -----------------------------------------------------------------
// Main entry point
// -----------------------------------------------------------------

/**
 * Process one sync job: load config, decrypt token, run sync, finalize.
 * Always completes or fails the job — never throws to the caller.
 */
export async function processSyncJob(
  db: SupabaseClient,
  job: SyncJob
): Promise<void> {
  try {
    // Load whatsapp_config for this account
    const { data: config, error: cfgErr } = await db
      .from('whatsapp_config')
      .select('id, phone_number_id, waba_id, access_token, user_id, is_coexistence, business_app_sync_enabled')
      .eq('id', job.whatsapp_config_id)
      .maybeSingle()

    if (cfgErr || !config) {
      await failJob(db, job.id, 'WhatsApp config not found', 'CONFIG_NOT_FOUND')
      return
    }

    if (!config.is_coexistence || !config.business_app_sync_enabled) {
      await failJob(db, job.id, 'Coexistence or sync not enabled', 'SYNC_DISABLED')
      return
    }

    if (!config.access_token) {
      await failJob(db, job.id, 'No access token on config', 'NO_TOKEN')
      return
    }

    let accessToken: string
    try {
      accessToken = decrypt(config.access_token)
    } catch (err) {
      await failJob(db, job.id, 'Could not decrypt access token', 'TOKEN_DECRYPT_FAILED')
      return
    }

    const ownerUserId: string = config.user_id
    const phoneNumberId: string = config.phone_number_id

    // Run the requested sync type
    let contactsSynced = 0
    let messagesSynced = 0

    if (job.sync_type === 'contacts' || job.sync_type === 'full') {
      contactsSynced = await syncContacts(
        db, job.account_id, ownerUserId, phoneNumberId, accessToken
      )
    }

    if (job.sync_type === 'history' || job.sync_type === 'full') {
      messagesSynced = await syncHistory(
        db, job.account_id, ownerUserId, phoneNumberId, accessToken
      )
    }

    // Complete job and stamp business_app_sync_last_at on the config row
    await db.rpc('complete_business_app_sync_job', {
      p_job_id: job.id,
      p_contacts_synced: contactsSynced,
      p_messages_synced: messagesSynced,
      p_metadata: {
        phone_number_id: phoneNumberId,
        sync_type: job.sync_type,
        completed_at: new Date().toISOString(),
      },
    })

    console.log(
      `[coexistence-sync] job ${job.id} complete — contacts: ${contactsSynced}, messages: ${messagesSynced}`
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[coexistence-sync] job ${job.id} failed:`, message)
    await failJob(db, job.id, message)
  }
}

// -----------------------------------------------------------------
// Contacts sync
// -----------------------------------------------------------------

/**
 * Pull Business App contacts from Meta's SMB API and upsert into the
 * Sendly contacts table, deduplicating on phone_normalized.
 *
 * Returns the number of contacts written (created or updated).
 */
async function syncContacts(
  db: SupabaseClient,
  accountId: string,
  ownerUserId: string,
  phoneNumberId: string,
  accessToken: string
): Promise<number> {
  let synced = 0
  let after: string | null = null

  // Paginate through the SMB contacts endpoint
  for (let page = 0; page < 50; page++) {
    const url = new URL(`${META_GRAPH}/${phoneNumberId}/smb_app_data`)
    url.searchParams.set('access_token', accessToken)
    url.searchParams.set('fields', 'contacts')
    url.searchParams.set('limit', String(CONTACTS_PAGE_SIZE))
    if (after) url.searchParams.set('after', after)

    const res = await fetch(url.toString())

    if (!res.ok) {
      const body = await res.text()
      console.error(`[coexistence-sync] contacts page ${page} failed:`, body)
      break
    }

    const json = await res.json() as {
      contacts?: MetaSmbContact[]
      paging?: { cursors?: { after?: string }; next?: string }
    }

    const contacts = json.contacts ?? []
    if (contacts.length === 0) break

    // Upsert each contact
    for (const c of contacts) {
      const phone = c.phone ?? c.wa_id
      if (!phone) continue

      // Normalize and validate the phone before touching the DB
      const normalized = normalizePhone(phone)
      if (!normalized || !isValidE164(`+${normalized}`)) continue

      const e164 = `+${normalized}`
      const name = c.name?.trim() || null

      try {
        const existing = await findExistingContact(db, accountId, e164)

        if (existing) {
          // Backfill name and wa_user_id if missing
          const patch: Record<string, unknown> = {}
          if (!existing.name && name) patch.name = name
          if (!existing.wa_user_id && c.wa_id) patch.wa_user_id = c.wa_id

          if (Object.keys(patch).length > 0) {
            await db
              .from('contacts')
              .update(patch)
              .eq('id', existing.id)
              .eq('account_id', accountId)
          }
        } else {
          // Create new contact
          const { error: insertErr } = await db
            .from('contacts')
            .insert({
              account_id: accountId,
              user_id: ownerUserId,
              phone: e164,
              name: name ?? e164,
              wa_user_id: c.wa_id ?? null,
            })

          if (insertErr && !isUniqueViolation(insertErr)) {
            console.error('[coexistence-sync] contact insert failed:', insertErr.message)
            continue
          }
        }

        synced++
      } catch (err) {
        console.error('[coexistence-sync] contact upsert error:', err)
      }
    }

    // Advance cursor
    after = json.paging?.cursors?.after ?? null
    if (!after || !json.paging?.next) break
  }

  return synced
}

// -----------------------------------------------------------------
// History sync
// -----------------------------------------------------------------

/**
 * Pull Business App message history from Meta's SMB API and insert
 * into Sendly's messages table (via find-or-create conversation).
 *
 * Returns the number of messages stored.
 */
async function syncHistory(
  db: SupabaseClient,
  accountId: string,
  ownerUserId: string,
  phoneNumberId: string,
  accessToken: string
): Promise<number> {
  let synced = 0
  let after: string | null = null

  for (let page = 0; page < 20; page++) {
    const url = new URL(`${META_GRAPH}/${phoneNumberId}/smb_app_data`)
    url.searchParams.set('access_token', accessToken)
    url.searchParams.set('fields', 'messages')
    url.searchParams.set('limit', String(HISTORY_PAGE_SIZE))
    if (after) url.searchParams.set('after', after)

    const res = await fetch(url.toString())

    if (!res.ok) {
      const body = await res.text()
      console.error(`[coexistence-sync] history page ${page} failed:`, body)
      break
    }

    const json = await res.json() as {
      messages?: MetaSmbMessage[]
      paging?: { cursors?: { after?: string }; next?: string }
    }

    const messages = json.messages ?? []
    if (messages.length === 0) break

    for (const msg of messages) {
      // Determine the customer's phone from direction
      const customerWaId = msg.direction === 'inbound' ? msg.from : msg.to
      if (!customerWaId) continue

      const phone = `+${normalizePhone(customerWaId)}`
      if (!isValidE164(phone)) continue

      try {
        // Find or create contact
        const { contactId } = await findOrCreateContactForSync(
          db, accountId, ownerUserId, phone, customerWaId
        )

        // Find or create conversation
        const { conversationId } = await findOrCreateConversationForSync(
          db, accountId, ownerUserId, contactId
        )

        // Insert message (idempotent — unique on message_id)
        const isInbound = msg.direction === 'inbound'
        const sentAt = new Date(parseInt(msg.timestamp, 10) * 1000).toISOString()
        const contentText = msg.text?.body ?? null
        const messageType = msg.type === 'text' ? 'text' : msg.type

        const { error: msgErr } = await db
          .from('messages')
          .upsert(
            {
              conversation_id: conversationId,
              message_id: msg.id,
              content_text: contentText,
              message_type: messageType,
              direction: isInbound ? 'inbound' : 'outbound',
              status: 'delivered',         // historic — already delivered
              sent_at: sentAt,
              created_at: sentAt,
            },
            { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }
          )

        if (msgErr) {
          console.error('[coexistence-sync] message upsert failed:', msgErr.message)
          continue
        }

        synced++
      } catch (err) {
        console.error('[coexistence-sync] message sync error:', err)
      }
    }

    after = json.paging?.cursors?.after ?? null
    if (!after || !json.paging?.next) break
  }

  return synced
}

// -----------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------

async function findOrCreateContactForSync(
  db: SupabaseClient,
  accountId: string,
  ownerUserId: string,
  phone: string,
  waId: string
): Promise<{ contactId: string }> {
  const existing = await findExistingContact(db, accountId, phone)
  if (existing) return { contactId: existing.id }

  const { data, error } = await db
    .from('contacts')
    .insert({
      account_id: accountId,
      user_id: ownerUserId,
      phone,
      name: phone,
      wa_user_id: waId,
    })
    .select('id')
    .single()

  if (error) {
    if (isUniqueViolation(error)) {
      // Race: another concurrent job inserted the same contact
      const retry = await findExistingContact(db, accountId, phone)
      if (retry) return { contactId: retry.id }
    }
    throw new Error(`Contact insert failed: ${error.message}`)
  }

  return { contactId: data.id }
}

async function findOrCreateConversationForSync(
  db: SupabaseClient,
  accountId: string,
  ownerUserId: string,
  contactId: string
): Promise<{ conversationId: string }> {
  // Use maybeSingle() pattern to avoid PGRST116 on 0 or ≥2 rows
  const { data: rows } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true })
    .limit(1)

  if (rows && rows.length > 0) return { conversationId: rows[0].id }

  const { data, error } = await db
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: ownerUserId,
      contact_id: contactId,
      status: 'open',
    })
    .select('id')
    .single()

  if (error) {
    if (isUniqueViolation(error)) {
      const { data: retry } = await db
        .from('conversations')
        .select('id')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: true })
        .limit(1)
      if (retry && retry.length > 0) return { conversationId: retry[0].id }
    }
    throw new Error(`Conversation insert failed: ${error.message}`)
  }

  return { conversationId: data.id }
}

async function failJob(
  db: SupabaseClient,
  jobId: string,
  message: string,
  code?: string
): Promise<void> {
  try {
    await db.rpc('fail_business_app_sync_job', {
      p_job_id: jobId,
      p_error_message: message,
      p_error_code: code ?? null,
    })
  } catch (err) {
    console.error('[coexistence-sync] could not fail job', jobId, err)
  }
}
