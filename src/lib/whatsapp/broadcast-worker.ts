// ============================================================
// broadcast-worker.ts
//
// Processes one broadcast_job: loads the recipients, resolves the
// broadcast plan, calls deliverBroadcast(), stamps counts.
//
// Called by GET /api/whatsapp/broadcast/cron for each claimed job.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type { BroadcastJob } from './broadcast-queue';
import {
  deliverBroadcast,
  finalizeBroadcastStatus,
  type BroadcastPlan,
} from './broadcast-core';
import { decrypt } from './encryption';
import { resolveTemplateRow } from './template-body';
import { completeBroadcastJob, failBroadcastJob } from './broadcast-queue';

interface BroadcastRecipient {
  id: string;
  template_params: unknown;
  contact: {
    id: string;
    phone: string | null;
  }[] | null;  // Supabase returns joins as arrays
}

/**
 * Process one broadcast_job: load recipients, build plan, deliver.
 * Marks the job 'done' or 'failed' when complete.
 */
export async function processBroadcastJob(
  db: SupabaseClient,
  job: BroadcastJob
): Promise<void> {
  try {
    // Load broadcast + config + template once for the whole batch
    const { data: broadcast, error: bcError } = await db
      .from('broadcasts')
      .select('*, whatsapp_config:whatsapp_config_id(*)')
      .eq('id', job.broadcast_id)
      .maybeSingle();

    if (bcError || !broadcast) {
      await failBroadcastJob(db, job.id, 'Broadcast not found');
      return;
    }

    const config = broadcast.whatsapp_config;
    if (!config || !config.phone_number_id || !config.access_token) {
      await failBroadcastJob(db, job.id, 'WhatsApp config not found or incomplete');
      return;
    }

    const accessToken = decrypt(config.access_token);
    const templateName = broadcast.template_name;
    const templateLanguage = broadcast.template_language;

    if (!templateName) {
      await failBroadcastJob(db, job.id, 'Broadcast has no template_name');
      return;
    }

    // Load template row for header/button components
    const resolvedTemplate = await resolveTemplateRow(
      db,
      job.account_id,
      templateName,
      templateLanguage
    );
    if (resolvedTemplate.malformed) {
      await failBroadcastJob(db, job.id, 'Template row is malformed');
      return;
    }
    const templateRow = resolvedTemplate.row;

    // Load recipient rows for this job's batch
    const { data: recipients, error: recipErr } = await db
      .from('broadcast_recipients')
      .select('id, template_params, contact:contacts(id, phone)')
      .in('id', job.recipient_ids)
      .eq('status', 'pending');  // Only send pending ones (skip 'sent' if job is rerun)

    if (recipErr) {
      await failBroadcastJob(db, job.id, `Failed to load recipients: ${recipErr.message}`);
      return;
    }

    if (!recipients || recipients.length === 0) {
      // All recipients in this batch already sent (from earlier job run?) — mark done.
      await completeBroadcastJob(db, job.id, 0, 0);
      return;
    }

    // Build the plan — same structure as broadcast-core.deliverBroadcast expects
    const planned = (recipients as BroadcastRecipient[])
      .filter((r) => {
        const contact = Array.isArray(r.contact) ? r.contact[0] : r.contact;
        return contact?.phone;
      })
      .map((r) => {
        const contact = Array.isArray(r.contact) ? r.contact[0] : r.contact;
        return {
          recipientRowId: r.id,
          phone: contact!.phone!,
          params: Array.isArray(r.template_params) ? (r.template_params as string[]) : [],
        };
      });

    const plan: BroadcastPlan = {
      broadcastId: job.broadcast_id,
      templateName,
      templateLanguage: resolvedTemplate.language,
      phoneNumberId: config.phone_number_id,
      accessToken,
      templateRow,
      planned,
      rejected: 0,
    };

    // Deliver — same fan-out + phone-variant retry logic as broadcast-core
    await deliverBroadcast(db, plan);

    // Count results (deliverBroadcast already stamped each recipient row)
    const { data: counts } = await db
      .from('broadcast_recipients')
      .select('status')
      .in('id', job.recipient_ids);

    let sentCount = 0;
    let failedCount = 0;
    if (counts) {
      for (const row of counts as { status: string }[]) {
        if (row.status === 'sent') sentCount++;
        else if (row.status === 'failed') failedCount++;
      }
    }

    await completeBroadcastJob(db, job.id, sentCount, failedCount);

    // Update aggregate broadcast status (ready, sending, sent, partial)
    await finalizeBroadcastStatus(db, job.broadcast_id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[broadcast-worker] job ${job.id} failed:`, message);
    await failBroadcastJob(db, job.id, message);
  }
}
