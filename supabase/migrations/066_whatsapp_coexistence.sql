-- Migration 066: WhatsApp Coexistence Support
-- Enables Business App + Cloud API on same phone number

-- Add coexistence flag to whatsapp_config
ALTER TABLE whatsapp_config
ADD COLUMN is_coexistence BOOLEAN NOT NULL DEFAULT false;

-- Add index for filtering coexistence connections
CREATE INDEX idx_whatsapp_config_coexistence 
ON whatsapp_config(account_id, is_coexistence) 
WHERE is_coexistence = true;

-- Add metadata to store Business App state
ALTER TABLE whatsapp_config
ADD COLUMN business_app_last_active_at TIMESTAMPTZ,
ADD COLUMN business_app_sync_enabled BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN business_app_sync_last_at TIMESTAMPTZ;

COMMENT ON COLUMN whatsapp_config.is_coexistence IS 
'True if this connection uses Coexistence mode (Business App + Cloud API on same number)';

COMMENT ON COLUMN whatsapp_config.business_app_last_active_at IS 
'Last time Business App was used on this number (tracked via smb_app_state_sync webhooks)';

COMMENT ON COLUMN whatsapp_config.business_app_sync_enabled IS 
'Whether to sync Business App contacts and history via SMB APIs';

COMMENT ON COLUMN whatsapp_config.business_app_sync_last_at IS 
'Last successful sync from Business App via /smb_app_data API';

-- Create business_app_sync_jobs table for tracking Business App sync jobs
CREATE TABLE business_app_sync_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  whatsapp_config_id UUID NOT NULL REFERENCES whatsapp_config(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  
  sync_type TEXT NOT NULL CHECK (sync_type IN ('contacts', 'history', 'full')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  
  contacts_synced INTEGER DEFAULT 0,
  messages_synced INTEGER DEFAULT 0,
  
  error_message TEXT,
  error_code TEXT,
  
  metadata JSONB DEFAULT '{}',
  
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for job queue processing
CREATE INDEX idx_business_app_sync_jobs_pending 
ON business_app_sync_jobs(account_id, status, created_at)
WHERE status = 'pending';

-- Index for cleanup and monitoring
CREATE INDEX idx_business_app_sync_jobs_completed 
ON business_app_sync_jobs(whatsapp_config_id, completed_at DESC)
WHERE status IN ('completed', 'failed');

-- RLS policies for business_app_sync_jobs
ALTER TABLE business_app_sync_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view sync jobs for their active company"
ON business_app_sync_jobs
FOR SELECT
USING (is_account_member(account_id));

CREATE POLICY "Service role can manage all sync jobs"
ON business_app_sync_jobs
FOR ALL
USING (auth.role() = 'service_role');

-- Function to claim next pending sync job (for worker)
CREATE OR REPLACE FUNCTION claim_next_business_app_sync_job(
  p_timeout_minutes INTEGER DEFAULT 10
)
RETURNS business_app_sync_jobs
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_job business_app_sync_jobs;
  v_stale_threshold TIMESTAMPTZ;
BEGIN
  v_stale_threshold := NOW() - (p_timeout_minutes || ' minutes')::INTERVAL;
  
  -- Find next pending job or stale running job
  WITH candidate AS (
    SELECT *
    FROM business_app_sync_jobs
    WHERE status = 'pending'
       OR (status = 'running' AND started_at < v_stale_threshold)
    ORDER BY created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE business_app_sync_jobs j
  SET 
    status = 'running',
    started_at = NOW(),
    updated_at = NOW()
  FROM candidate
  WHERE j.id = candidate.id
  RETURNING j.* INTO v_job;
  
  RETURN v_job;
END;
$$;

-- Function to complete sync job
CREATE OR REPLACE FUNCTION complete_business_app_sync_job(
  p_job_id UUID,
  p_contacts_synced INTEGER DEFAULT 0,
  p_messages_synced INTEGER DEFAULT 0,
  p_metadata JSONB DEFAULT '{}'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE business_app_sync_jobs
  SET 
    status = 'completed',
    completed_at = NOW(),
    contacts_synced = p_contacts_synced,
    messages_synced = p_messages_synced,
    metadata = p_metadata,
    updated_at = NOW()
  WHERE id = p_job_id;
  
  -- Update whatsapp_config sync timestamp
  UPDATE whatsapp_config
  SET business_app_sync_last_at = NOW()
  WHERE id = (SELECT whatsapp_config_id FROM business_app_sync_jobs WHERE id = p_job_id);
END;
$$;

-- Function to fail sync job
CREATE OR REPLACE FUNCTION fail_business_app_sync_job(
  p_job_id UUID,
  p_error_message TEXT,
  p_error_code TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE business_app_sync_jobs
  SET 
    status = 'failed',
    completed_at = NOW(),
    error_message = p_error_message,
    error_code = p_error_code,
    updated_at = NOW()
  WHERE id = p_job_id;
END;
$$;

-- Function to enqueue sync job
CREATE OR REPLACE FUNCTION enqueue_business_app_sync(
  p_whatsapp_config_id UUID,
  p_sync_type TEXT DEFAULT 'full'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_job_id UUID;
  v_account_id UUID;
BEGIN
  -- Get account_id from whatsapp_config
  SELECT account_id INTO v_account_id
  FROM whatsapp_config
  WHERE id = p_whatsapp_config_id;
  
  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'WhatsApp config not found: %', p_whatsapp_config_id;
  END IF;
  
  -- Check if sync is enabled
  IF NOT EXISTS (
    SELECT 1 FROM whatsapp_config 
    WHERE id = p_whatsapp_config_id 
    AND is_coexistence = true 
    AND business_app_sync_enabled = true
  ) THEN
    RAISE EXCEPTION 'Business App sync not enabled for this config';
  END IF;
  
  -- Create job
  INSERT INTO business_app_sync_jobs (
    whatsapp_config_id,
    account_id,
    sync_type,
    status
  )
  VALUES (
    p_whatsapp_config_id,
    v_account_id,
    p_sync_type,
    'pending'
  )
  RETURNING id INTO v_job_id;
  
  RETURN v_job_id;
END;
$$;

-- Add audit logging
INSERT INTO audit_logs (actor_type, action, meta)
SELECT 
  'system',
  'migration_executed',
  jsonb_build_object(
    'migration', '066_whatsapp_coexistence',
    'description', 'Added WhatsApp Coexistence support with Business App sync infrastructure',
    'tables_modified', ARRAY['whatsapp_config', 'business_app_sync_jobs']
  );
