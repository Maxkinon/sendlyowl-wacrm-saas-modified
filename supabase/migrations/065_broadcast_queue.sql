-- ============================================================
-- Migration 065: Broadcast queue (server-side fan-out worker)
-- ============================================================
-- Replaces the browser-driven fan-out in /api/whatsapp/broadcast
-- with a server-side queue processed by a cron endpoint.
--
-- Architecture (mirrors automation_pending_executions):
--   1. POST /api/whatsapp/broadcast — validates, creates broadcast
--      record, enqueues one broadcast_job per batch, returns 202.
--   2. GET /api/whatsapp/broadcast/cron — drains due jobs using an
--      atomic claim (status='running') to prevent double-processing.
--   3. deliverBroadcast() (existing broadcast-core library) handles
--      the actual fan-out for each claimed job.
--
-- broadcast_jobs maps to a broadcast + account and stores the
-- delivery plan as a JSONB array of recipient IDs. A single
-- broadcast can spawn multiple jobs when the recipient count
-- exceeds the per-job cap (1 000 recipients per job, same as the
-- existing resume cap).
--
-- Status lifecycle:
--   pending → running → done | failed
--
-- The claim step is a conditional UPDATE:
--   UPDATE broadcast_jobs
--   SET status='running', claimed_at=NOW()
--   WHERE id=? AND status='pending'
--
-- Exactly one worker wins; concurrent cron invocations skip claimed
-- jobs — same pattern as automation_pending_executions.
-- ============================================================

CREATE TABLE IF NOT EXISTS broadcast_jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id      UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  broadcast_id    UUID NOT NULL REFERENCES broadcasts(id) ON DELETE CASCADE,

  -- Which recipient IDs to process in this job. Stored as an array
  -- of broadcast_recipient.id UUIDs so the worker can SELECT in one
  -- query without re-planning the full broadcast.
  recipient_ids   UUID[] NOT NULL DEFAULT '{}',

  status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','running','done','failed')),

  -- When to run this job. NULL means run immediately (next cron tick).
  -- Populated for future-scheduled broadcasts.
  run_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Concurrency lock
  claimed_at      TIMESTAMPTZ,

  -- Telemetry
  sent_count      INTEGER NOT NULL DEFAULT 0,
  failed_count    INTEGER NOT NULL DEFAULT 0,
  error           TEXT,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_broadcast_jobs_pending
  ON broadcast_jobs (run_at ASC)
  WHERE status = 'pending';

CREATE INDEX idx_broadcast_jobs_broadcast
  ON broadcast_jobs (broadcast_id);

COMMENT ON TABLE broadcast_jobs IS
  'Server-side broadcast fan-out queue. Each row represents a batch of recipients to deliver for a broadcast. Drained by GET /api/whatsapp/broadcast/cron.';

-- ============================================================
-- Stale job recovery
-- ============================================================
-- A job that has been 'running' for more than 20 minutes is
-- presumed stale (crashed worker, Next.js request timeout). The
-- cron endpoint calls this function to reset it to 'pending' so
-- it gets retried on the next tick.

CREATE OR REPLACE FUNCTION requeue_stalled_broadcast_jobs(
  p_stale_ms INTEGER DEFAULT 1200000  -- 20 minutes
) RETURNS INTEGER AS $$
DECLARE
  v_cutoff TIMESTAMPTZ := NOW() - (p_stale_ms || ' milliseconds')::INTERVAL;
  v_count  INTEGER;
BEGIN
  UPDATE broadcast_jobs
  SET
    status     = 'pending',
    claimed_at = NULL,
    error      = 'Requeued after stall (claimed_at < ' || v_cutoff::TEXT || ')',
    updated_at = NOW()
  WHERE status = 'running'
    AND claimed_at < v_cutoff;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- RLS: service role only
-- ============================================================
-- broadcast_jobs are only accessed by the cron endpoint (service
-- role key) and the broadcast route (admin-scoped insert). Regular
-- users never see this table.

ALTER TABLE broadcast_jobs ENABLE ROW LEVEL SECURITY;

-- Service role bypasses RLS; regular users (anon/authenticated) get no access.
-- No explicit policy needed — table is locked to service-role reads/writes.
