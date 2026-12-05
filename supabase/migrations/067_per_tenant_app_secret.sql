-- Migration 067: Per-Tenant App Secret (Optional Override)
-- Allows each tenant to have their own Meta App Secret for multi-app deployments

-- Add optional app_secret column to whatsapp_config
ALTER TABLE whatsapp_config
ADD COLUMN app_secret TEXT;

COMMENT ON COLUMN whatsapp_config.app_secret IS
'Optional per-tenant Meta App Secret for webhook signature verification. 
When set, overrides the global META_APP_SECRET env var for this tenant.
Stored encrypted like access_token. Useful for multi-app SaaS deployments 
where different tenants use different Meta Apps.';

-- Index for future queries (not currently used, but useful for admin tooling)
CREATE INDEX idx_whatsapp_config_has_app_secret
ON whatsapp_config(account_id)
WHERE app_secret IS NOT NULL;

-- Add audit logging
INSERT INTO audit_logs (actor_type, action, meta)
SELECT
  'system',
  'migration_executed',
  jsonb_build_object(
    'migration', '067_per_tenant_app_secret',
    'description', 'Added optional per-tenant app_secret to whatsapp_config',
    'tables_modified', ARRAY['whatsapp_config']
  );
