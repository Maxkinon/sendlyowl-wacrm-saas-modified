// ============================================================
// broadcast-queue.ts
//
// PostgreSQL-backed broadcast job queue (migration 065).
//
// Design mirrors automation_pending_executions:
//   - POST /api/whatsapp/broadcast enqueues one or more jobs
//   - GET  /api/whatsapp/broadcast/cron drains due jobs
//   - Atomic claim (UPDATE … WHERE status='pending') prevents double-send
//   - Stale job recovery resets crashed 'running' rows
//
// Each job holds an array of broadcast_recipient UUIDs, capped at
// BROADCAST_JOB_BATCH_SIZE. Splitting by batch keeps any single
// cron tick from timing out for large audiences.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

/** Recipients processed per job. Keeps cron ticks well inside 300s. */
export const BROADCAST_JOB_BATCH_SIZE = 500;

/** A cron tick processes at most this many jobs to bound its own runtime. */
export const BROADCAST_CRON_MAX_JOBS = 20;

/** Jobs that have been 'running' longer than this are presumed stale. */
export const BROADCAST_JOB_STALE_MS = 20 * 60 * 1000; // 20 minutes

// ── Types ──────────────────────────────────────────────────

export interface BroadcastJob {
  id: string;
  account_id: string;
  broadcast_id: string;
  recipient_ids: string[];
  status: 'pending' | 'running' | 'done' | 'failed';
  run_at: string;
  claimed_at: string | null;
  sent_count: number;
  failed_count: number;
  error: string | null;
  created_at: string;
  updated_at: string;
}

// ── Enqueue ────────────────────────────────────────────────

/**
 * Enqueue broadcast_jobs for all recipient_ids. Splits the array
 * into BROADCAST_JOB_BATCH_SIZE chunks so no single job times out.
 *
 * Uses the service-role client — called from the API route after
 * creating the broadcast + recipient rows.
 */
export async function enqueueBroadcastJobs(
  db: SupabaseClient,
  accountId: string,
  broadcastId: string,
  recipientIds: string[],
  runAt: Date = new Date()
): Promise<string[]> {
  if (recipientIds.length === 0) return [];

  const rows = chunk(recipientIds, BROADCAST_JOB_BATCH_SIZE).map((batch) => ({
    account_id:   accountId,
    broadcast_id: broadcastId,
    recipient_ids: batch,
    run_at:       runAt.toISOString(),
  }));

  const { data, error } = await db
    .from('broadcast_jobs')
    .insert(rows)
    .select('id');

  if (error) {
    throw new Error(`[broadcast-queue] failed to enqueue jobs: ${error.message}`);
  }

  return (data ?? []).map((r: { id: string }) => r.id);
}

// ── Claim ──────────────────────────────────────────────────

/**
 * Atomically claim a pending job. Returns the claimed job, or null
 * if another worker got there first (or the row doesn't exist).
 */
export async function claimBroadcastJob(
  db: SupabaseClient,
  jobId: string
): Promise<BroadcastJob | null> {
  const { data, error } = await db
    .from('broadcast_jobs')
    .update({ status: 'running', claimed_at: new Date().toISOString() })
    .eq('id', jobId)
    .eq('status', 'pending')   // The claim predicate — only one wins
    .select()
    .maybeSingle();

  if (error) {
    console.error('[broadcast-queue] claim error:', error.message);
    return null;
  }
  return data as BroadcastJob | null;
}

// ── Complete / fail ────────────────────────────────────────

export async function completeBroadcastJob(
  db: SupabaseClient,
  jobId: string,
  sentCount: number,
  failedCount: number
): Promise<void> {
  const { error } = await db
    .from('broadcast_jobs')
    .update({
      status:       'done',
      sent_count:   sentCount,
      failed_count: failedCount,
      updated_at:   new Date().toISOString(),
    })
    .eq('id', jobId);

  if (error) {
    console.error('[broadcast-queue] complete error:', error.message);
  }
}

export async function failBroadcastJob(
  db: SupabaseClient,
  jobId: string,
  errorMessage: string
): Promise<void> {
  const { error } = await db
    .from('broadcast_jobs')
    .update({
      status:     'failed',
      error:      errorMessage.slice(0, 1000),
      updated_at: new Date().toISOString(),
    })
    .eq('id', jobId);

  if (error) {
    console.error('[broadcast-queue] fail error:', error.message);
  }
}

// ── Stale job recovery ─────────────────────────────────────

/**
 * Reset jobs that have been 'running' longer than BROADCAST_JOB_STALE_MS.
 * Called at the top of each cron tick before claiming new work.
 */
export async function requeueStalledBroadcastJobs(
  db: SupabaseClient
): Promise<number> {
  const cutoff = new Date(Date.now() - BROADCAST_JOB_STALE_MS).toISOString();

  const { data, error } = await db.rpc('requeue_stalled_broadcast_jobs', {
    p_stale_ms: BROADCAST_JOB_STALE_MS,
  });

  if (error) {
    console.error('[broadcast-queue] stale requeue rpc error:', error.message);
    // Fallback to direct UPDATE if RPC fails
    const { data: rows } = await db
      .from('broadcast_jobs')
      .update({
        status:     'pending',
        claimed_at: null,
        error:      `Requeued after stall (claimed_at < ${cutoff})`,
        updated_at: new Date().toISOString(),
      })
      .eq('status', 'running')
      .lt('claimed_at', cutoff)
      .select('id');
    return Array.isArray(rows) ? rows.length : 0;
  }

  return typeof data === 'number' ? data : 0;
}

// ── Helpers ────────────────────────────────────────────────

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}
