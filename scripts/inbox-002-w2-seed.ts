/**
 * INBOX-002 W2: seed a LOCAL Supabase for the two-staff assignment walk.
 *
 *   scripts/inbox-002-w2-dev-app.sh seed      (sets the env, then runs this)
 *   scripts/inbox-002-w2-dev-app.sh cleanup
 *
 * Restaurant A ("W2 茶餐廳 INBOX-002") gets two staff logins: staff A, whose
 * display name (the email's local part, staffNameLookup) is long and accented,
 * and staff B. Conversations: two unassigned (one awaiting staff), one held by
 * staff B, one resolved. Restaurant B gets one conversation and one user that
 * A's staff must never see or be offered. Inbox switched on for both.
 *
 * GoTrue refuses a non-ASCII email on create, so staff A is created with an
 * ASCII address and renamed in auth.users by SQL: local walk data only. Fake
 * data only (+999 phones, example.test). Refuses a non-local URL. Re-running
 * replaces exactly the rows this script owns (fixed ids below).
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { InboxKeyring } from '../src/domain/inbox/inbox-keyring'
import { localSupabaseUrl } from './eats365-crm-setup-guard'

const A = 'a3a3a3a3-0000-4000-8000-00000000a003'
const B = 'b3b3b3b3-0000-4000-8000-00000000b003'
const STAFF_A = 'maría-josé.fernández-de-la-cruz-ñúñez-østergård@example.test'
const STAFF_A_CREATE = 'inbox-002-w2-staff-a@example.test'
const STAFF_B = 'kit-wong@example.test'
const OTHER = 'inbox-002-w2-other@example.test'
const CRED_DIR = join(homedir(), '.config', 'inbox-002-w2')

const url = localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)
if (!url) throw new Error('inbox-002-w2-seed: NEXT_PUBLIC_SUPABASE_URL is not a local Supabase; refusing')
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const rawKey = process.env.INBOX_ENCRYPTION_KEY
if (!serviceKey || !rawKey) throw new Error('inbox-002-w2-seed: SUPABASE_SERVICE_ROLE_KEY and INBOX_ENCRYPTION_KEY are required')
const keyring = InboxKeyring.fromKeys(Buffer.from(rawKey, 'base64'))

const PG = ['-X', '-h', '127.0.0.1', '-p', process.env.PGPORT ?? '56162', '-U', 'postgres', '-d', 'postgres']
function psql(sql: string): string {
  return execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim()
}
const q = (value: string | null) => (value === null ? 'NULL' : `'${value.replace(/'/g, "''")}'`)

async function admin(path: string, init: { method: string; body?: unknown }) {
  const res = await fetch(new URL(`/auth/v1/admin/${path}`, url!), {
    method: init.method,
    headers: { apikey: serviceKey!, authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  if (!res.ok) throw new Error(`inbox-002-w2-seed: auth admin ${init.method} ${path} → ${res.status}`)
  return res.json() as Promise<Record<string, unknown>>
}

async function deleteUser(email: string) {
  const id = psql(`SELECT id FROM auth.users WHERE email = ${q(email)}`)
  if (id) await admin(`users/${id}`, { method: 'DELETE' })
}

async function createUser(email: string, password: string, renameTo?: string): Promise<string> {
  await deleteUser(renameTo ?? email)
  await deleteUser(email)
  const id = (await admin('users', { method: 'POST', body: { email, password, email_confirm: true } })).id as string
  if (renameTo) {
    psql(`UPDATE auth.users SET email = ${q(renameTo)} WHERE id = ${q(id)};
          UPDATE auth.identities SET identity_data = identity_data || jsonb_build_object('email', ${q(renameTo)}) WHERE user_id = ${q(id)}`)
  }
  return id
}

function cleanup() {
  const ids = `${q(A)}, ${q(B)}`
  psql(`DELETE FROM admin_audit_logs WHERE details->>'restaurant_id' IN (${ids});
        DELETE FROM conversation_windows WHERE restaurant_id IN (${ids});
        DELETE FROM whatsapp_messages WHERE restaurant_id IN (${ids});
        DELETE FROM restaurants WHERE id IN (${ids})`)
}

const now = Date.now()
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

interface Msg { kind: 'in' | 'out'; automated?: boolean; text: string; minutesAgo: number; staff?: string }
interface Conv { restaurant: string; phone: string; name: string; handoff?: boolean; resolvedBy?: string; assignee?: string; unread: number; messages: Msg[] }

function insertConversation(c: Conv) {
  const lastIn = Math.min(...c.messages.filter((m) => m.kind === 'in').map((m) => m.minutesAgo))
  const last = Math.min(...c.messages.map((m) => m.minutesAgo))
  const convId = psql(`INSERT INTO inbox_conversations (restaurant_id, phone_e164, contact_name, unread_count, last_message_at, last_inbound_at, handoff_at, handoff_reason, resolved_at, resolved_by_user_id, assigned_user_id, assigned_at)
    VALUES (${q(c.restaurant)}, ${q(c.phone)}, ${q(c.name)}, ${c.unread}, ${q(ago(last))}, ${q(ago(lastIn))}, ${c.handoff ? q(ago(last + 1)) : 'NULL'}, ${c.handoff ? "'keyword'" : 'NULL'},
            ${c.resolvedBy ? q(ago(last - 5)) : 'NULL'}, ${c.resolvedBy ? q(c.resolvedBy) : 'NULL'}, ${c.assignee ? q(c.assignee) : 'NULL'}, ${c.assignee ? q(ago(last)) : 'NULL'})
    RETURNING id`).split('\n')[0]
  for (const m of c.messages) {
    const sealed = keyring.seal(m.text)
    psql(`INSERT INTO inbox_messages (restaurant_id, conversation_id, kind, automated, message_type, body_ciphertext, body_key_id, sent_at, provider_message_id, status, author_user_id)
      VALUES (${q(c.restaurant)}, ${q(convId)}, ${q(m.kind)}, ${m.automated === true}, 'text', ${q(sealed.ciphertext)}, ${q(sealed.keyId)}, ${q(ago(m.minutesAgo))},
              ${q(`wamid.seed-${randomBytes(8).toString('hex')}`)}, ${m.kind === 'in' ? 'NULL' : "'delivered'"}, ${m.staff ? q(m.staff) : 'NULL'})`)
  }
  psql(`UPDATE inbox_conversations c SET last_message_id = (SELECT id FROM inbox_messages m WHERE m.conversation_id = c.id ORDER BY sent_at DESC, id DESC LIMIT 1) WHERE c.id = ${q(convId)}`)
  psql(`INSERT INTO conversation_windows (restaurant_id, phone_e164, opened_at, last_inbound_at, expires_at)
        VALUES (${q(c.restaurant)}, ${q(c.phone)}, ${q(ago(lastIn))}, ${q(ago(lastIn))}, ${q(ago(lastIn - 24 * 60))})`)
  return convId
}

async function seed() {
  cleanup()
  const password = randomBytes(18).toString('base64url')
  const staffA = await createUser(STAFF_A_CREATE, password, STAFF_A)
  const staffB = await createUser(STAFF_B, password)
  const other = await createUser(OTHER, password)
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, status) VALUES
          (${q(A)}, 'W2 茶餐廳 INBOX-002', 'inbox-002-w2-a', '+99930000011', 'inbox-002-w2-pnid-a', 'active'),
          (${q(B)}, 'W2 Other Restaurant INBOX-002', 'inbox-002-w2-b', '+99930000012', 'inbox-002-w2-pnid-b', 'active');
        INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES (${q(staffA)}, ${q(A)}, 'staff'), (${q(staffB)}, ${q(A)}, 'staff'), (${q(other)}, ${q(B)}, 'admin');
        INSERT INTO inbox_enabled_restaurants (restaurant_id, note) VALUES (${q(A)}, 'INBOX-002 W2 local walk'), (${q(B)}, 'INBOX-002 W2 local walk')`)

  const ids: Record<string, string> = {}
  ids.claim = insertConversation({
    restaurant: A, phone: '+999550000301', name: '陳大文', handoff: true, unread: 2,
    messages: [
      { kind: 'in', text: '你好，我想訂今晚 7 點 4 位', minutesAgo: 30 },
      { kind: 'out', automated: true, text: '多謝你的訊息！請按以下選項：1. 訂座 2. 查詢積分', minutesAgo: 29 },
      { kind: 'in', text: '可唔可以搵真人幫手？🙏', minutesAgo: 12 },
    ],
  })
  ids.open = insertConversation({
    restaurant: A, phone: '+999550000302', name: 'Mary Wong', unread: 1,
    messages: [{ kind: 'in', text: 'Do you have vegetarian dishes?', minutesAgo: 45 }],
  })
  ids.heldByB = insertConversation({
    restaurant: A, phone: '+999550000303', name: 'Zoë Ng', assignee: staffB, unread: 0,
    messages: [
      { kind: 'in', text: 'Can I bring a cake on Friday?', minutesAgo: 90 },
      { kind: 'out', staff: staffB, text: 'Of course, we can keep it in the fridge.', minutesAgo: 85 },
    ],
  })
  ids.resolved = insertConversation({
    restaurant: A, phone: '+999550000304', name: 'Amy Lee', resolvedBy: staffB, unread: 0,
    messages: [{ kind: 'in', text: 'Thanks, all good!', minutesAgo: 200 }],
  })
  ids.other = insertConversation({
    restaurant: B, phone: '+999550000401', name: 'B Diner (never visible to A)', unread: 3,
    messages: [{ kind: 'in', text: 'Restaurant B only', minutesAgo: 20 }],
  })

  mkdirSync(CRED_DIR, { recursive: true, mode: 0o700 })
  const credFile = join(CRED_DIR, 'staff.env')
  writeFileSync(credFile, [
    `W2_STAFF_A_EMAIL=${STAFF_A}`, `W2_STAFF_A_ID=${staffA}`, `W2_STAFF_B_EMAIL=${STAFF_B}`, `W2_STAFF_B_ID=${staffB}`,
    `W2_OTHER_EMAIL=${OTHER}`, `W2_OTHER_ID=${other}`, `W2_PASSWORD=${password}`, `W2_RESTAURANT_A=${A}`, `W2_RESTAURANT_B=${B}`, '',
  ].join('\n'), { mode: 0o600 })
  chmodSync(credFile, 0o600)
  writeFileSync(join(CRED_DIR, 'conversations.json'), JSON.stringify(ids, null, 2), { mode: 0o600 })
  console.log(`inbox-002-w2-seed: seeded restaurants A and B, ${Object.keys(ids).length} conversations, 3 logins; credentials in ${credFile}`)
}

async function main() {
  if (process.argv[2] === 'cleanup') {
    cleanup()
    for (const email of [STAFF_A, STAFF_A_CREATE, STAFF_B, OTHER]) await deleteUser(email)
    console.log('inbox-002-w2-seed: removed the seed restaurants and logins')
  } else {
    await seed()
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'inbox-002-w2-seed failed')
  process.exit(1)
})
