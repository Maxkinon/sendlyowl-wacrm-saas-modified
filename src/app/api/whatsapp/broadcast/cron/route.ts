// ============================================================
// GET /api/whatsapp/broadcast/cron
//
// Worker endpoint: drains pending broadcast_jobs from the queue.
// Designed to be hit on a schedule (Vercel Cron / external pinger).
//
// Requires the `x-cron-secret` header to match BROADCAST_CRON_SECRET.
//
// Per tick:
//   1. Requeue any stalled 'running' jobs (> 20 min — presumed dead)
//   2. Claim up to BROADCAST_CRON_MAX_JOBS pending jobs
//   3. Process each claimed job via processBroadcastJob()
//
// Returns: { processed, requeued }
// ============================================================

import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  BROADCAST_CRON_MAX_JOBS,
  claimBroadcastJob,
  requeueStalledBroadcastJobs,
  type BroadcastJob,
} from '@/lib/whatsapp/broadcast-queue';
import { processBroadcastJob } from '@/lib/whatsapp/broadcast-worker';

// Each job runs up to ~15 seconds (1 000 recipients × ~15 ms/send).
// 20 jobs × 15 s = 300 s — matches the maxDuration on resume route.
export const maxDuration = 300;

export async function GET(request: Request) {
  const expected = process.env.BROADCAST_CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: 'Broadcast cron not configured — set BROADCAST_CRON_SECRET.' }, { status: 503 });
  }

  const supplied = request.headers.get('x-cron-secret') ?? '';
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(expected);
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = supabaseAdmin();

  // 1. Recover stalled jobs from prior cron invocations
  const requeued = await requeueStalledBroadcastJobs(db);

  // 2. Fetch up to BROADCAST_CRON_MAX_JOBS pending jobs due now
  const now = new Date().toISOString();
  const { data: due, error } = await db
    .from('broadcast_jobs')
    .select('*')
    .eq('status', 'pending')
    .lte('run_at', now)
    .order('run_at', { ascending: true })
    .limit(BROADCAST_CRON_MAX_JOBS);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!due || due.length === 0) {
    return NextResponse.json({ processed: 0, requeued });
  }

  // 3. Claim + process each job. The claim is atomic so a concurrent
  // invocation of this endpoint skips already-claimed rows.
  let processed = 0;
  for (const row of due) {
    const claimed = await claimBroadcastJob(db, row.id as string);
    if (!claimed) continue; // Another worker got there first

    await processBroadcastJob(db, claimed as BroadcastJob);
    processed++;
  }

  return NextResponse.json({ processed, requeued });
}
