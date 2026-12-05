#!/usr/bin/env node
/**
 * scripts/create-user.mjs
 *
 * Creates an already-confirmed Sendly user through the Supabase admin
 * API, so no confirmation email is sent (useful when Supabase's email
 * rate limit is hit during local testing).
 *
 * The signup trigger still runs, so the user gets an organization,
 * a default company and an owner membership, exactly like /signup.
 *
 * Usage:
 *   node scripts/create-user.mjs <email> <password> [full name] [--super-admin]
 *
 * Example:
 *   node scripts/create-user.mjs admin@sendly.test 'StrongPass#123' 'Sendly Admin' --super-admin
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local.
 */

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env.local');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local');
  process.exit(1);
}

const args = process.argv.slice(2);
const superAdmin = args.includes('--super-admin');
const [email, password, fullName] = args.filter((a) => a !== '--super-admin');

if (!email || !password) {
  console.error("Usage: node scripts/create-user.mjs <email> <password> [full name] [--super-admin]");
  process.exit(1);
}
if (password.length < 8) {
  console.error('Password must be at least 8 characters.');
  process.exit(1);
}

const headers = {
  apikey: key,
  Authorization: `Bearer ${key}`,
  'Content-Type': 'application/json',
};

// 1. Create a confirmed auth user (fires the handle_new_user trigger)
const res = await fetch(`${url}/auth/v1/admin/users`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName ?? '' },
  }),
});
const user = await res.json();
if (!res.ok) {
  console.error('Could not create user:', user.msg ?? user.message ?? JSON.stringify(user));
  process.exit(1);
}
console.log(`Created user ${user.email} (${user.id})`);

// 2. Confirm the trigger set up the profile and company
const profRes = await fetch(
  `${url}/rest/v1/profiles?user_id=eq.${user.id}&select=account_id,account_role`,
  { headers }
);
const [profile] = await profRes.json();
if (!profile?.account_id) {
  console.error('User was created but no profile/company was set up. Check migration 074 is applied.');
  process.exit(1);
}
console.log(`Company ${profile.account_id} created, role: ${profile.account_role}`);

// 3. Optionally promote to super admin
if (superAdmin) {
  const saRes = await fetch(`${url}/rest/v1/super_admins`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=minimal' },
    body: JSON.stringify({ user_id: user.id }),
  });
  if (!saRes.ok) {
    console.error('Could not add super admin:', await saRes.text());
    process.exit(1);
  }
  console.log('Promoted to super admin. Log in at http://localhost:3000/admin/login');
} else {
  console.log('Log in at http://localhost:3000/login');
}
