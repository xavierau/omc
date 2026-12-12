/**
 * INBOX-003 W2: seed this tree's LOCAL Supabase (slot 18) for the media UI walk.
 *
 *   scripts/inbox-003-w2-dev-app.sh seed      (sets the env, then runs this)
 *   scripts/inbox-003-w2-dev-app.sh cleanup
 *
 * One pilot restaurant (inbox switched on) with one staff login for the
 * browser. Fake data only (+999 phones, example.test). Refuses a non-local
 * URL. The login lands in ~/.config/inbox-003-w2/staff.env (mode 600), never printed.
 * Conversations and media are created by the walk through signed webhooks and
 * W1a's real media job, not here.
 */
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { localSupabaseUrl } from './eats365-crm-setup-guard'

const A = 'a3a3a3a3-0000-4000-8000-00000000a218'
const STAFF = 'inbox-003-w2-staff@example.test'
const DIR = join(homedir(), '.config', 'inbox-003-w2')

const url = localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)
if (!url) throw new Error('inbox-003-w2-seed: NEXT_PUBLIC_SUPABASE_URL is not a local Supabase; refusing')
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

const PG = ['-X', '-h', '127.0.0.1', '-p', process.env.PGPORT ?? '56182', '-U', 'postgres', '-d', 'postgres']
const psql = (sql: string) => execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim()

async function admin(path: string, method: string, body?: unknown) {
  const res = await fetch(new URL(`/auth/v1/admin/${path}`, url!), {
    method,
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`inbox-003-w2-seed: auth admin ${method} ${path} → ${res.status}`)
  return res.json() as Promise<Record<string, unknown>>
}

async function deleteUser(email: string) {
  const id = psql(`SELECT id FROM auth.users WHERE email = '${email}'`)
  if (id) await admin(`users/${id}`, 'DELETE')
}

function cleanup() {
  psql(`DELETE FROM admin_audit_logs WHERE details->>'restaurant_id' = '${A}';
        DELETE FROM conversation_windows WHERE restaurant_id = '${A}';
        DELETE FROM whatsapp_messages WHERE restaurant_id = '${A}';
        DELETE FROM restaurants WHERE id = '${A}'`)
}

async function seed() {
  cleanup()
  await deleteUser(STAFF)
  const password = randomBytes(18).toString('base64url')
  const staff = (await admin('users', 'POST', { email: STAFF, password, email_confirm: true })).id as string
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, status) VALUES
          ('${A}', 'W2 茶餐廳 INBOX-003', 'inbox-003-w2-a', '+99930000218', 'inbox-003-w2-pnid-a', 'active');
        INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES ('${staff}', '${A}', 'staff');
        INSERT INTO inbox_enabled_restaurants (restaurant_id, note) VALUES ('${A}', 'INBOX-003 W2 local walk')`)
  mkdirSync(DIR, { recursive: true, mode: 0o700 })
  const file = join(DIR, 'staff.env')
  writeFileSync(file, `W2_STAFF_EMAIL=${STAFF}\nW2_PASSWORD=${password}\nW2_RESTAURANT=${A}\nW2_PNID=inbox-003-w2-pnid-a\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
  console.log(`inbox-003-w2-seed: restaurant ${A} (pilot), 1 staff login in ${file}`)
}

void (process.argv[2] === 'cleanup'
  ? (async () => { cleanup(); await deleteUser(STAFF); console.log('inbox-003-w2-seed: cleaned up') })()
  : seed()
).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'inbox-003-w2-seed failed')
  process.exit(1)
})
