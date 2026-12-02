#!/usr/bin/env node
// Creates the platform admin account (or restores a revoked admin). Run once per admin:
//
//   node --env-file=.env.local scripts/create-admin.mjs --email you@example.com --name "Your Name" [--username boss]
//
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY. The password comes from ADMIN_PASSWORD,
// or a strong one is generated and printed once. An existing account keeps its password.
// On first sign-in the admin sets up two-step verification (an authenticator app).
import { randomInt } from 'node:crypto';
import { parseArgs } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string', default: '' },
    username: { type: 'string' },
  },
});

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;
if (!values.email || !url || !secretKey) {
  console.error('Usage: node --env-file=.env.local scripts/create-admin.mjs --email you@example.com --name "Your Name" [--username boss]');
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set.');
  process.exit(1);
}

function generatePassword() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    const chars = Array.from({ length: 16 }, () => alphabet[randomInt(alphabet.length)]).join('');
    if (/[a-zA-Z]/.test(chars) && /[0-9]/.test(chars)) return chars;
  }
}

const supabase = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
const email = values.email.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD || generatePassword();

const created = await supabase.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  user_metadata: { full_name: values.name },
});
const exists = created.error && ['email_exists', 'user_already_exists'].includes(created.error.code ?? '');
if (created.error && !exists) {
  console.error(`Could not create the account: ${created.error.message}`);
  process.exit(1);
}

const { data: userId, error } = await supabase.rpc('service_bootstrap_admin', {
  p_email: email,
  p_full_name: values.name,
  p_username: values.username ?? null,
});
if (error) {
  console.error(`Could not grant the admin role: ${error.message}`);
  process.exit(1);
}

console.log(`Admin ready: ${email} (${userId})`);
if (exists) {
  console.log('The account already existed; its password was not changed.');
} else if (!process.env.ADMIN_PASSWORD) {
  console.log(`Password (shown once, store it safely): ${password}`);
}
console.log('Sign in at /login; the first sign-in sets up two-step verification.');
