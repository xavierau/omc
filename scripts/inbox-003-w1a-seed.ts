/**
 * INBOX-003 W1a: seed this tree's LOCAL Supabase for the media walk and mint
 * session cookies for curl.
 *
 *   scripts/inbox-003-w1a-dev-app.sh seed      (sets the env, then runs this)
 *   scripts/inbox-003-w1a-dev-app.sh cleanup
 *
 * Restaurant A (pilot: inbox switched on) with one staff login; restaurant B
 * (inbox on) with one admin login that must never read A's media. Fake data
 * only (+999 phones, example.test). Refuses a non-local URL. Cookies land in
 * ~/.config/inbox-003-w1a/cookie-{a,b}.txt (mode 600), never printed.
 */
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createServerClient } from '@supabase/ssr'
import { localSupabaseUrl } from './eats365-crm-setup-guard'

const A = 'a3a3a3a3-0000-4000-8000-00000000a113'
const B = 'b3b3b3b3-0000-4000-8000-00000000b113'
const STAFF_A = 'inbox-003-w1a-staff-a@example.test'
const ADMIN_B = 'inbox-003-w1a-admin-b@example.test'
const DIR = join(homedir(), '.config', 'inbox-003-w1a')

const url = localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)
if (!url) throw new Error('inbox-003-w1a-seed: NEXT_PUBLIC_SUPABASE_URL is not a local Supabase; refusing')
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

const PG = ['-X', '-h', '127.0.0.1', '-p', process.env.PGPORT ?? '56152', '-U', 'postgres', '-d', 'postgres']
const psql = (sql: string) => execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim()

async function admin(path: string, method: string, body?: unknown) {
  const res = await fetch(new URL(`/auth/v1/admin/${path}`, url!), {
    method,
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`inbox-003-w1a-seed: auth admin ${method} ${path} → ${res.status}`)
  return res.json() as Promise<Record<string, unknown>>
}

async function deleteUser(email: string) {
  const id = psql(`SELECT id FROM auth.users WHERE email = '${email}'`)
  if (id) await admin(`users/${id}`, 'DELETE')
}

async function createUser(email: string, password: string) {
  await deleteUser(email)
  return (await admin('users', 'POST', { email, password, email_confirm: true })).id as string
}

/** The cookie header the app's @supabase/ssr server client reads. */
async function cookieFor(email: string, password: string, tenantId: string): Promise<string> {
  const jar = new Map<string, string>()
  const client = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, anonKey, {
    cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (c) => c.forEach(({ name, value }) => jar.set(name, value)) },
  })
  const { error } = await client.auth.signInWithPassword({ email, password })
  if (error) throw new Error(`inbox-003-w1a-seed: sign-in failed (${error.status})`)
  // x-tenant-id: the tenant the dashboard's picker would have selected.
  return [...[...jar].map(([n, v]) => `${n}=${v}`), `x-tenant-id=${tenantId}`].join('; ')
}

function cleanup() {
  psql(`DELETE FROM admin_audit_logs WHERE details->>'restaurant_id' IN ('${A}', '${B}');
        DELETE FROM conversation_windows WHERE restaurant_id IN ('${A}', '${B}');
        DELETE FROM whatsapp_messages WHERE restaurant_id IN ('${A}', '${B}');
        DELETE FROM restaurants WHERE id IN ('${A}', '${B}')`)
}

async function seed() {
  cleanup()
  const password = randomBytes(18).toString('base64url')
  const staffA = await createUser(STAFF_A, password)
  const adminB = await createUser(ADMIN_B, password)
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, status) VALUES
          ('${A}', 'W1a 茶餐廳 INBOX-003', 'inbox-003-w1a-a', '+99930000111', 'inbox-003-w1a-pnid-a', 'active'),
          ('${B}', 'W1a Other INBOX-003', 'inbox-003-w1a-b', '+99930000112', 'inbox-003-w1a-pnid-b', 'active');
        INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES ('${staffA}', '${A}', 'staff'), ('${adminB}', '${B}', 'admin');
        INSERT INTO inbox_enabled_restaurants (restaurant_id, note) VALUES ('${A}', 'INBOX-003 W1a local walk'), ('${B}', 'INBOX-003 W1a local walk')`)
  mkdirSync(DIR, { recursive: true, mode: 0o700 })
  for (const [name, email, tenant] of [['a', STAFF_A, A], ['b', ADMIN_B, B]] as const) {
    const file = join(DIR, `cookie-${name}.txt`)
    writeFileSync(file, await cookieFor(email, password, tenant), { mode: 0o600 })
    chmodSync(file, 0o600)
  }
  console.log(`inbox-003-w1a-seed: restaurants A=${A} (pilot) and B=${B}; 2 logins; cookies in ${DIR}`)
}

void (process.argv[2] === 'cleanup'
  ? (async () => { cleanup(); for (const e of [STAFF_A, ADMIN_B]) await deleteUser(e); console.log('inbox-003-w1a-seed: cleaned up') })()
  : seed()
).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'inbox-003-w1a-seed failed')
  process.exit(1)
})
