-- ============================================================
-- 081_event_automation.sql
--
-- Lets data from outside (incoming webhooks) and business events
-- (orders, bookings, tickets) drive Automations and Flows.
--
-- inbound_webhooks
--   * two new actions:
--       event.only            — only start automations/flows
--       message.send_template — send an approved WhatsApp template
--   * phone_mode / default_country: how to read the phone number
--       plus    — must start with + (strictest)
--       digits  — full international number, + optional
--                 ("917029622169" → +917029622169)  [default]
--       country — local numbers get default_country prefixed
--                 ("01711…" with 880 → +8801711…)
--   * template_config: { template_name, language, params: [path|text],
--                        tags: [..] } for message.send_template
--   * last_payload / last_payload_at: the most recent body, shown in
--     the mapping editor so fields can be picked instead of typed
--
-- webhook_deliveries.dedupe_key: with a unique index per inbound hook,
-- the same external id (transaction id, order id) is processed once.
--
-- flows.trigger_type: event triggers, same names as automations.
-- ============================================================

ALTER TABLE inbound_webhooks DROP CONSTRAINT IF EXISTS inbound_webhooks_action_check;
ALTER TABLE inbound_webhooks ADD CONSTRAINT inbound_webhooks_action_check
  CHECK (action IN ('contact.upsert', 'order.create', 'booking.create', 'ticket.create',
                    'event.only', 'message.send_template'));

ALTER TABLE inbound_webhooks ADD COLUMN IF NOT EXISTS phone_mode TEXT NOT NULL DEFAULT 'digits';
ALTER TABLE inbound_webhooks DROP CONSTRAINT IF EXISTS inbound_webhooks_phone_mode_check;
ALTER TABLE inbound_webhooks ADD CONSTRAINT inbound_webhooks_phone_mode_check
  CHECK (phone_mode IN ('plus', 'digits', 'country'));
ALTER TABLE inbound_webhooks ADD COLUMN IF NOT EXISTS default_country TEXT
  CHECK (default_country IS NULL OR default_country ~ '^[1-9][0-9]{0,3}$');
ALTER TABLE inbound_webhooks ADD COLUMN IF NOT EXISTS template_config JSONB NOT NULL DEFAULT '{}';
ALTER TABLE inbound_webhooks ADD COLUMN IF NOT EXISTS last_payload JSONB;
ALTER TABLE inbound_webhooks ADD COLUMN IF NOT EXISTS last_payload_at TIMESTAMPTZ;

-- Browser reads (admins) may see the new non-secret columns.
GRANT SELECT (phone_mode, default_country, template_config, last_payload, last_payload_at)
  ON inbound_webhooks TO authenticated;

ALTER TABLE webhook_deliveries ADD COLUMN IF NOT EXISTS dedupe_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS webhook_deliveries_inbound_dedupe_idx
  ON webhook_deliveries (inbound_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL AND inbound_id IS NOT NULL AND success;

ALTER TABLE flows DROP CONSTRAINT IF EXISTS flows_trigger_type_check;
ALTER TABLE flows ADD CONSTRAINT flows_trigger_type_check
  CHECK (trigger_type IN ('keyword', 'first_inbound_message', 'manual',
                          'webhook_received', 'order_created', 'order_status_changed',
                          'payment_status_changed', 'booking_created', 'booking_status_changed',
                          'ticket_created'));

ALTER TABLE flow_nodes DROP CONSTRAINT IF EXISTS flow_nodes_node_type_check;
ALTER TABLE flow_nodes ADD CONSTRAINT flow_nodes_node_type_check
  CHECK (node_type IN ('start', 'send_buttons', 'send_list', 'send_message', 'send_media',
                       'collect_input', 'condition', 'set_tag', 'handoff', 'http_fetch', 'end',
                       'send_template', 'wait', 'http_request', 'update_order'));
