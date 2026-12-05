// One-off generator for migration 075.
//
// Migration 061 dropped is_account_member() with CASCADE, which deleted
// every RLS policy that called it. This script finds the last definition
// of each of those policies in migrations 001–060 and prints them.
//
// The DROPPED list is copied verbatim from the Postgres error that listed
// the dependent objects when 061 first tried a plain DROP FUNCTION.

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations');

const DROPPED = `
contacts_select contacts|contacts_insert contacts|contacts_update contacts|contacts_delete contacts
tags_select tags|tags_insert tags|tags_update tags|tags_delete tags
custom_fields_select custom_fields|custom_fields_insert custom_fields|custom_fields_update custom_fields|custom_fields_delete custom_fields
contact_notes_select contact_notes|contact_notes_insert contact_notes|contact_notes_update contact_notes|contact_notes_delete contact_notes
conversations_select conversations|conversations_insert conversations|conversations_update conversations|conversations_delete conversations
whatsapp_config_select whatsapp_config|whatsapp_config_insert whatsapp_config|whatsapp_config_update whatsapp_config|whatsapp_config_delete whatsapp_config
message_templates_select message_templates|message_templates_insert message_templates|message_templates_update message_templates|message_templates_delete message_templates
pipelines_select pipelines|pipelines_insert pipelines|pipelines_update pipelines|pipelines_delete pipelines
deals_select deals|deals_insert deals|deals_update deals|deals_delete deals
broadcasts_select broadcasts|broadcasts_insert broadcasts|broadcasts_update broadcasts|broadcasts_delete broadcasts
automations_select automations|automations_insert automations|automations_update automations|automations_delete automations
automation_logs_select automation_logs
flows_select flows|flows_insert flows|flows_update flows|flows_delete flows
flow_runs_select flow_runs
contact_tags_select contact_tags|contact_tags_modify contact_tags
contact_custom_values_select contact_custom_values|contact_custom_values_modify contact_custom_values
messages_select messages|messages_modify messages
pipeline_stages_select pipeline_stages|pipeline_stages_modify pipeline_stages
broadcast_recipients_select broadcast_recipients|broadcast_recipients_modify broadcast_recipients
automation_steps_select automation_steps|automation_steps_modify automation_steps
flow_nodes_select flow_nodes|flow_nodes_modify flow_nodes
flow_run_events_select flow_run_events
message_reactions_select message_reactions|message_reactions_modify message_reactions
profiles_select profiles
accounts_select accounts|accounts_update accounts
account_invitations_select account_invitations|account_invitations_modify account_invitations
member_presence_select member_presence
api_keys_select api_keys|api_keys_insert api_keys|api_keys_update api_keys|api_keys_delete api_keys
webhook_endpoints_select webhook_endpoints|webhook_endpoints_insert webhook_endpoints|webhook_endpoints_update webhook_endpoints|webhook_endpoints_delete webhook_endpoints
ai_configs_select ai_configs|ai_configs_insert ai_configs|ai_configs_update ai_configs|ai_configs_delete ai_configs
ai_knowledge_documents_select ai_knowledge_documents|ai_knowledge_documents_insert ai_knowledge_documents|ai_knowledge_documents_update ai_knowledge_documents|ai_knowledge_documents_delete ai_knowledge_documents
ai_knowledge_chunks_select ai_knowledge_chunks|ai_knowledge_chunks_insert ai_knowledge_chunks|ai_knowledge_chunks_update ai_knowledge_chunks|ai_knowledge_chunks_delete ai_knowledge_chunks
ai_usage_log_select ai_usage_log
quick_replies_select quick_replies|quick_replies_insert quick_replies|quick_replies_update quick_replies|quick_replies_delete quick_replies
`.trim().split(/\n|\|/).map((s) => s.trim()).filter(Boolean).map((s) => {
  const [name, table] = s.split(' ');
  return { name, table, key: `${table}.${name}` };
});

// Strip SQL line comments so commented-out examples aren't parsed.
const stripComments = (sql) => sql.replace(/--[^\n]*/g, '');

const files = readdirSync(dir).filter((f) => /^0([0-5]\d|60)_.*\.sql$/.test(f)).sort();
const latest = new Map(); // key -> { sql, file }

const re = /CREATE\s+POLICY\s+(?:"([^"]+)"|([\w]+))\s+ON\s+(?:public\.)?(\w+)\b[\s\S]*?;/gi;
for (const f of files) {
  const sql = stripComments(readFileSync(join(dir, f), 'utf8'));
  for (const m of sql.matchAll(re)) {
    const name = m[1] ?? m[2];
    const table = m[3];
    latest.set(`${table}.${name}`, { sql: m[0].trim(), file: f });
  }
}

const missing = DROPPED.filter((d) => !latest.has(d.key));
if (missing.length) {
  console.error('No definition found for:', missing.map((m) => m.key).join(', '));
  process.exit(1);
}

const out = [];
for (const d of DROPPED) {
  const { sql, file } = latest.get(d.key);
  out.push(`-- ${d.table}.${d.name}  (last defined in ${file})`);
  out.push(`DROP POLICY IF EXISTS ${d.name} ON public.${d.table};`);
  out.push(sql.replace(/\s+/g, ' ').replace(/ ;$/, ';'));
  out.push('');
}
console.error(`Rebuilt ${DROPPED.length} policies`);
process.stdout.write(out.join('\n'));
