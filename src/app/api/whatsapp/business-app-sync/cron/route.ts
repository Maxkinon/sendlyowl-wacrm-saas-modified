// ============================================================
// GET /api/whatsapp/business-app-sync/cron
//
// Worker endpoint: drains pending business_app_sync_jobs.
// Hit on a schedule (Coolify cron / external pinger).
//
// Requires the `x-cron-secret` header to equal BUSINESS_APP_SYNC_SECRET.
//
// Per tick:
//   1. Claim up to MAX_JOBS_PER_TICK pending jobs (the DB function
//      handles stale requeue atomically inside the same claim call).
//   2. Process each job via processSyncJob().
//
// Returns: { processed }
// ============================================================

import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { processSyncJob, type SyncJob } from '@/lib/whatsapp/coexistence-sync-worker'

// At most 10 sync jobs per tick.  One job fetches up to 200 contacts
// + 100 messages (≈ 30 Meta API calls × ~300 ms each = ~9 s).
// 10 jobs × 9 s = 90 s — safely within maxDuration.
const MAX_JOBS_PER_TICK = 10

export const maxDuration = 300

export async function GET(request: Request) {
  const expected = process.env.BUSINESS_APP_SYNC_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: 'Business app sync not configured — set BUSINESS_APP_SYNC_SECRET.' },
      { status: 503 }
    )
  }

  const supplied = request.headers.get('x-cron-secret') ?? ''
  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = supabaseAdmin()
  let processed = 0

  for (let i = 0; i < MAX_JOBS_PER_TICK; i++) {
    // The DB function uses FOR UPDATE SKIP LOCKED and handles stale
    // 'running' rows automatically — no separate requeue step needed.
    const { data: job, error } = await db.rpc('claim_next_business_app_sync_job', {
      p_timeout_minutes: 10,
    })

    if (error) {
      console.error('[business-app-sync/cron] claim error:', error.message)
      break
    }

    // null return means no pending jobs remain
    if (!job) break

    await processSyncJob(db, job as SyncJob)
    processed++
  }

  return NextResponse.json({ processed })
}
