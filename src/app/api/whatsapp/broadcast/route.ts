import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { enqueueBroadcastJobs } from '@/lib/whatsapp/broadcast-queue'
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * Two input shapes are accepted:
 *
 *   NEW (preferred — supports per-recipient variable substitution):
 *     {
 *       recipients: Array<{ phone: string; params: string[] }>,
 *       template_name, template_language,
 *       name?,               // optional campaign name
 *       scheduled_at?        // ISO8601 — defer delivery until this time
 *     }
 *
 *   LEGACY (all phones receive the same params — kept so existing
 *   callers don't break):
 *     {
 *       phone_numbers: string[],
 *       template_params: string[],
 *       template_name, template_language
 *     }
 *
 * Returns 202 Accepted immediately. Actual delivery is handled
 * asynchronously by the broadcast cron worker.
 */
interface NewRecipient {
  phone: string
  params?: string[]
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`broadcast:${userId}`, RATE_LIMITS.broadcast)
    if (!limit.success) {
      return rateLimitResponse(limit)
    }

    const body = await request.json()
    const {
      recipients: newRecipients,
      phone_numbers,
      template_name,
      template_language,
      template_params,
      name: broadcastName,
      scheduled_at,
    } = body

    // Normalize to a list of {phone, params} regardless of input shape.
    let recipients: NewRecipient[]
    if (Array.isArray(newRecipients) && newRecipients.length > 0) {
      recipients = newRecipients
    } else if (Array.isArray(phone_numbers) && phone_numbers.length > 0) {
      const shared: string[] = Array.isArray(template_params) ? template_params : []
      recipients = phone_numbers.map((phone: string) => ({ phone, params: shared }))
    } else {
      return NextResponse.json(
        { error: t('broadcast.recipientsRequired') },
        { status: 400 }
      )
    }

    if (!template_name) {
      return NextResponse.json(
        { error: t('broadcast.templateNameRequired') },
        { status: 400 }
      )
    }

    // Validate WhatsApp is configured before creating the broadcast row.
    const { data: config, error: configError } = await supabase
      .from('whatsapp_config')
      .select('id, phone_number_id')
      .eq('account_id', accountId)
      .single()

    if (configError || !config) {
      return NextResponse.json(
        { error: t('common.whatsappNotConfiguredSetup') },
        { status: 400 }
      )
    }

    // Determine when jobs should run
    const runAt = scheduled_at
      ? new Date(scheduled_at as string)
      : new Date()

    // Create the broadcast row + recipient rows atomically via RPC.
    // The existing create_broadcast_with_recipients RPC handles this.
    const recipientPayload = recipients.map((r) => ({
      phone:  r.phone,
      params: r.params ?? [],
    }))

    const { data: broadcastRow, error: bcErr } = await supabase.rpc(
      'create_broadcast_with_recipients',
      {
        p_account_id:       accountId,
        p_user_id:          userId,
        p_template_name:    template_name,
        p_template_language: template_language ?? 'en',
        p_name:             broadcastName ?? null,
        p_recipients:       recipientPayload,
      }
    )

    if (bcErr || !broadcastRow) {
      console.error('[broadcast] create_broadcast_with_recipients error:', bcErr)
      return NextResponse.json(
        { error: t('broadcast.createFailed') },
        { status: 500 }
      )
    }

    const broadcastId = (broadcastRow as { id?: string }).id ?? (broadcastRow as string)

    // Fetch the created recipient IDs to enqueue
    const admin = supabaseAdmin()
    const { data: recipientRows, error: recipErr } = await admin
      .from('broadcast_recipients')
      .select('id')
      .eq('broadcast_id', broadcastId)
      .eq('status', 'pending')

    if (recipErr) {
      console.error('[broadcast] failed to fetch recipient IDs:', recipErr.message)
      return NextResponse.json(
        { error: t('broadcast.createFailed') },
        { status: 500 }
      )
    }

    const recipientIds = (recipientRows ?? []).map((r: { id: string }) => r.id)

    // Enqueue jobs — one job per BROADCAST_JOB_BATCH_SIZE recipients
    const jobIds = await enqueueBroadcastJobs(
      admin,
      accountId,
      broadcastId,
      recipientIds,
      runAt
    )

    return NextResponse.json({
      success:      true,
      broadcast_id: broadcastId,
      total:        recipients.length,
      jobs:         jobIds.length,
      scheduled_at: runAt.toISOString(),
      message:      t('broadcast.queued'),
    }, { status: 202 })

  } catch (error) {
    console.error('Error in WhatsApp broadcast POST:', error)
    return toErrorResponse(error)
  }
}
