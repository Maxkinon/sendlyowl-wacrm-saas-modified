#!/usr/bin/env node
/**
 * scripts/scale-test.mjs
 *
 * Scale-test: seeds a test account with up to 2M contacts and
 * measures query performance against the actual production DB.
 *
 * Usage:
 *   # Seed 100k contacts then run queries
 *   node scripts/scale-test.mjs --seed 100000 --account <account-id>
 *
 *   # Only run queries (no seeding)
 *   node scripts/scale-test.mjs --bench --account <account-id>
 *
 *   # Clean up seed data
 *   node scripts/scale-test.mjs --clean --account <account-id>
 *
 * Required env vars (or pass via .env.local):
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *
 * Measured queries (all indexed):
 *   1. Contact list page 1 (account_id ORDER BY name LIMIT 25)
 *   2. Contact name search ILIKE '%smith%'
 *   3. Inbox page 1 (account_id ORDER BY last_message_at DESC LIMIT 25)
 *   4. Inbox open-only
 *   5. Product list (account_id, is_active)
 *   6. export_contacts_page() — paginated cursor export
 *   7. platform_health_summary()
 */

import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// ── Load .env.local if it exists ────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = join(__dirname, '..', '.env.local');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.+)$/);
    if (m) process.env[m[1]] = m[2].trim();
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  process.exit(1);
}

const db = createClient(url, key);

// ── CLI parsing ──────────────────────────────────────────────
const args = process.argv.slice(2);
const getArg = (name) => {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 ? args[idx + 1] : null;
};
const hasFlag = (name) => args.includes(`--${name}`);

const accountId = getArg('account');
if (!accountId) {
  console.error('--account <account-id> is required');
  process.exit(1);
}

const BATCH = 2000;   // rows per INSERT batch
const SEED_MARKER = '__scale_test__';

// ── Utilities ────────────────────────────────────────────────

function time(label, fn) {
  return async (...a) => {
    const start = Date.now();
    const result = await fn(...a);
    const ms = Date.now() - start;
    const mark = ms < 50 ? '✅' : ms < 200 ? '⚠️ ' : '❌';
    console.log(`  ${mark} ${label.padEnd(55)} ${ms}ms`);
    return result;
  };
}

function phone(i) {
  return `+1${String(9000000000 + i).padStart(10, '0')}`;
}

function name(i) {
  const first = ['Alice','Bob','Charlie','Diana','Eve','Frank','Grace','Heidi'][i % 8];
  const last  = ['Smith','Jones','Brown','Davis','Wilson','Moore','Taylor','Anderson'][Math.floor(i / 8) % 8];
  return `${first} ${last}`;
}

// ── Seed ─────────────────────────────────────────────────────

async function seed(total) {
  console.log(`\nSeeding ${total.toLocaleString()} contacts into account ${accountId}…`);
  let inserted = 0;
  while (inserted < total) {
    const batch = Math.min(BATCH, total - inserted);
    const rows = Array.from({ length: batch }, (_, j) => ({
      account_id: accountId,
      user_id:    '00000000-0000-0000-0000-000000000000',
      phone:      phone(inserted + j),
      name:       name(inserted + j),
      company:    SEED_MARKER,
    }));
    const { error } = await db.from('contacts').insert(rows);
    if (error) {
      console.error(`Insert failed at ${inserted}:`, error.message);
      process.exit(1);
    }
    inserted += batch;
    if (inserted % 100000 === 0) {
      process.stdout.write(`  ${inserted.toLocaleString()} / ${total.toLocaleString()}\r`);
    }
  }
  console.log(`\n  Done — ${total.toLocaleString()} contacts seeded.`);
}

// ── Clean ────────────────────────────────────────────────────

async function clean() {
  console.log('\nCleaning up scale-test contacts…');
  const { error, count } = await db
    .from('contacts')
    .delete()
    .eq('account_id', accountId)
    .eq('company', SEED_MARKER);
  if (error) {
    console.error('Delete failed:', error.message);
    process.exit(1);
  }
  console.log(`  Removed scale-test contacts.`);
}

// ── Benchmark ────────────────────────────────────────────────

async function bench() {
  // Count rows first
  const { count: contactCount } = await db
    .from('contacts')
    .select('*', { count: 'exact', head: true })
    .eq('account_id', accountId);
  const { count: convCount } = await db
    .from('conversations')
    .select('*', { count: 'exact', head: true })
    .eq('account_id', accountId);

  console.log(`\nBenchmarking account ${accountId}`);
  console.log(`  Contacts:      ${(contactCount ?? 0).toLocaleString()}`);
  console.log(`  Conversations: ${(convCount ?? 0).toLocaleString()}`);
  console.log('');

  const queries = [
    time('Contact list p1 (account ORDER BY name)', async () =>
      db.from('contacts').select('id,name,phone').eq('account_id', accountId)
        .order('name').limit(25)
    ),
    time('Contact name search ILIKE "smith"', async () =>
      db.from('contacts').select('id,name,phone').eq('account_id', accountId)
        .ilike('name', '%Smith%').limit(25)
    ),
    time('Contact phone lookup', async () =>
      db.from('contacts').select('id,name,phone').eq('account_id', accountId)
        .eq('phone', phone(500000)).limit(1)
    ),
    time('Inbox p1 (all, last_message_at DESC)', async () =>
      db.from('conversations').select('id,status,last_message_text,last_message_at')
        .eq('account_id', accountId)
        .order('last_message_at', { ascending: false }).limit(25)
    ),
    time('Inbox p1 (open only)', async () =>
      db.from('conversations').select('id,status,last_message_text,last_message_at')
        .eq('account_id', accountId).eq('status', 'open')
        .order('last_message_at', { ascending: false }).limit(25)
    ),
    time('Product list (active)', async () =>
      db.from('products').select('id,name,price,stock').eq('account_id', accountId)
        .eq('is_active', true).order('created_at', { ascending: false }).limit(25)
    ),
    time('export_contacts_page() cursor export (1k rows)', async () =>
      db.rpc('export_contacts_page', { p_account_id: accountId, p_limit: 1000 })
    ),
    time('platform_health_summary() (requires superuser RLS bypass)', async () =>
      db.rpc('platform_health_summary')
    ),
  ];

  for (const q of queries) await q();

  console.log('\nThresholds: ✅ <50ms  ⚠️  50-200ms  ❌ >200ms\n');
}

// ── Main ─────────────────────────────────────────────────────

const seedCount = getArg('seed') ? parseInt(getArg('seed'), 10) : null;

if (hasFlag('clean')) {
  await clean();
} else if (seedCount) {
  await seed(seedCount);
  await bench();
} else if (hasFlag('bench')) {
  await bench();
} else {
  console.log('Usage:');
  console.log('  node scripts/scale-test.mjs --seed 100000 --account <id>');
  console.log('  node scripts/scale-test.mjs --bench  --account <id>');
  console.log('  node scripts/scale-test.mjs --clean  --account <id>');
}
