/**
 * INBOX-001 W2: seed a LOCAL Supabase for the inbox browser walk.
 *
 *   scripts/inbox-w2-dev-app.sh seed      (sets the env, then runs this)
 *   scripts/inbox-w2-dev-app.sh cleanup
 *
 * Restaurant A ("W2 Demo 茶餐廳") gets a staff login and conversations in
 * every state: handed over, window closing, window closed with an empty
 * contact name, a failed staff send with a long name, resolved, a purged
 * message, emoji text; plus templates (approved utility, approved marketing,
 * pending marketing, one needing an image). Restaurant B gets one conversation
 * that A's staff must never see. Fake data only: +999 phones (an unassigned
 * country code), made-up names, example.test email. Refuses a non-local URL.
 * Re-running replaces exactly the rows this script owns (fixed ids below).
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { InboxKeyring } from '../src/domain/inbox/inbox-keyring'
import { localSupabaseUrl } from './eats365-crm-setup-guard'

const A = 'a2a2a2a2-0000-4000-8000-00000000a002'
const B = 'b2b2b2b2-0000-4000-8000-00000000b002'
const STAFF_EMAIL = 'inbox-w2-staff@example.test'
const OTHER_EMAIL = 'inbox-w2-other@example.test'
const CRED_DIR = join(homedir(), '.config', 'inbox-w2')

const url = localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)
if (!url) throw new Error('inbox-w2-seed: NEXT_PUBLIC_SUPABASE_URL is not a local Supabase; refusing')
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const rawKey = process.env.INBOX_ENCRYPTION_KEY
if (!serviceKey || !rawKey) throw new Error('inbox-w2-seed: SUPABASE_SERVICE_ROLE_KEY and INBOX_ENCRYPTION_KEY are required')
const keyring = InboxKeyring.fromKeys(Buffer.from(rawKey, 'base64'))

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
function psql(sql: string): string {
  return execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()
}
const q = (value: string | null) => (value === null ? 'NULL' : `'${value.replace(/'/g, "''")}'`)

async function admin(path: string, init: { method: string; body?: unknown }) {
  const res = await fetch(new URL(`/auth/v1/admin/${path}`, url!), {
    method: init.method,
    headers: { apikey: serviceKey!, authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  if (!res.ok) throw new Error(`inbox-w2-seed: auth admin ${init.method} ${path} → ${res.status}`)
  return res.json() as Promise<Record<string, unknown>>
}

async function deleteUser(email: string) {
  const id = psql(`SELECT id FROM auth.users WHERE email = ${q(email)}`)
  if (id) await admin(`users/${id}`, { method: 'DELETE' })
}

async function createUser(email: string, password: string): Promise<string> {
  await deleteUser(email)
  const user = await admin('users', { method: 'POST', body: { email, password, email_confirm: true } })
  return user.id as string
}

function cleanup() {
  const ids = `${q(A)}, ${q(B)}`
  psql(`DELETE FROM admin_audit_logs WHERE details->>'restaurant_id' IN (${ids});
        DELETE FROM conversation_windows WHERE restaurant_id IN (${ids});
        DELETE FROM consent_records WHERE restaurant_id IN (${ids});
        DELETE FROM whatsapp_messages WHERE restaurant_id IN (${ids});
        DELETE FROM restaurants WHERE id IN (${ids})`)
}

const now = Date.now()
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

interface Msg { kind: 'in' | 'out'; automated?: boolean; text: string | null; minutesAgo: number; status?: string; statusError?: string; template?: string; staff?: boolean; purged?: boolean }
interface Conv { restaurant: string; phone: string; name: string | null; member?: string; handoff?: string; resolvedMinutesAgo?: number; unread: number; messages: Msg[] }

function insertConversation(c: Conv, staffId: string) {
  const lastIn = c.messages.filter((m) => m.kind === 'in').map((m) => m.minutesAgo).sort((x, y) => x - y)[0]
  const last = Math.min(...c.messages.map((m) => m.minutesAgo))
  const handoffAt = c.handoff ? q(ago(last + 1)) : 'NULL'
  const resolvedAt = c.resolvedMinutesAgo !== undefined ? q(ago(c.resolvedMinutesAgo)) : 'NULL'
  const convId = psql(`INSERT INTO inbox_conversations (restaurant_id, phone_e164, contact_name, unread_count, last_message_at, last_inbound_at, handoff_at, handoff_reason, resolved_at, resolved_by_user_id)
    VALUES (${q(c.restaurant)}, ${q(c.phone)}, ${q(c.name)}, ${c.unread}, ${q(ago(last))}, ${lastIn === undefined ? 'NULL' : q(ago(lastIn))}, ${handoffAt}, ${c.handoff ? q(c.handoff) : 'NULL'}, ${resolvedAt}, ${c.resolvedMinutesAgo !== undefined ? q(staffId) : 'NULL'})
    RETURNING id`).split('\n')[0]
  for (const m of c.messages) {
    const sealed = m.text === null || m.purged ? null : keyring.seal(m.text)
    const status = m.kind === 'in' ? 'NULL' : q(m.status ?? 'delivered')
    psql(`INSERT INTO inbox_messages (restaurant_id, conversation_id, kind, automated, message_type, body_ciphertext, body_key_id, body_purged_at, sent_at, provider_message_id, status, status_error, author_user_id, template_name)
      VALUES (${q(c.restaurant)}, ${q(convId)}, ${q(m.kind)}, ${m.automated === true}, ${m.template ? "'template'" : "'text'"}, ${q(sealed?.ciphertext ?? null)}, ${q(sealed?.keyId ?? null)},
              ${m.purged ? q(ago(m.minutesAgo - 90 * 24 * 60)) : 'NULL'}, ${q(ago(m.minutesAgo))}, ${m.status === 'failed' ? 'NULL' : q(`wamid.seed-${randomBytes(8).toString('hex')}`)}, ${status}, ${q(m.statusError ?? null)},
              ${m.staff ? q(staffId) : 'NULL'}, ${q(m.template ?? null)})`)
  }
  psql(`UPDATE inbox_conversations c SET last_message_id = (SELECT id FROM inbox_messages m WHERE m.conversation_id = c.id ORDER BY sent_at DESC, id DESC LIMIT 1) WHERE c.id = ${q(convId)}`)
  if (lastIn !== undefined && lastIn < 24 * 60) {
    psql(`INSERT INTO conversation_windows (restaurant_id, phone_e164, opened_at, last_inbound_at, expires_at)
          VALUES (${q(c.restaurant)}, ${q(c.phone)}, ${q(ago(lastIn))}, ${q(ago(lastIn))}, ${q(ago(lastIn - 24 * 60))})`)
  }
  if (c.member) psql(`INSERT INTO members (restaurant_id, phone, name) VALUES (${q(c.restaurant)}, ${q(c.phone)}, ${q(c.member)})`)
  return convId
}

const template = (restaurant: string, name: string, category: string, status: string, components: unknown[]) =>
  psql(`INSERT INTO whatsapp_templates (restaurant_id, name, language, category, status, components) VALUES (${q(restaurant)}, ${q(name)}, 'zh_HK', ${q(category)}, ${q(status)}, ${q(JSON.stringify(components))}::jsonb)`)

async function seed() {
  cleanup()
  const password = randomBytes(18).toString('base64url')
  const staffId = await createUser(STAFF_EMAIL, password)
  const otherId = await createUser(OTHER_EMAIL, password)
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, status) VALUES
          (${q(A)}, 'W2 Demo 茶餐廳', 'inbox-w2-demo-a', '+99930000001', 'inbox-w2-pnid-a', 'active'),
          (${q(B)}, 'W2 Other Restaurant', 'inbox-w2-demo-b', '+99930000002', 'inbox-w2-pnid-b', 'active');
        INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES (${q(staffId)}, ${q(A)}, 'staff'), (${q(otherId)}, ${q(B)}, 'staff')`)

  const H = 60
  const ids: Record<string, string> = {}
  ids.handedOver = insertConversation({
    restaurant: A, phone: '+999550000101', name: '陳大文', member: '陳大文', handoff: 'keyword', unread: 2,
    messages: [
      { kind: 'in', text: '舊訊息', minutesAgo: 2 * 24 * H, purged: true },
      { kind: 'in', text: '你好，我想訂今晚 7 點 4 位', minutesAgo: 50 },
      { kind: 'out', automated: true, text: '多謝你的訊息！請按以下選項：1. 訂座 2. 查詢積分', minutesAgo: 49, status: 'read' },
      { kind: 'in', text: '可唔可以搵真人幫手？', minutesAgo: 20 },
      { kind: 'in', text: '🍜🍣🥟 有冇窗口位？🎉🎉 謝謝 🙏', minutesAgo: 19 },
    ],
  }, staffId)
  ids.closing = insertConversation({
    restaurant: A, phone: '+999550000102', name: 'Mary Wong', unread: 1,
    messages: [
      { kind: 'in', text: 'Do you have vegetarian dishes?', minutesAgo: 21 * H },
      { kind: 'out', staff: true, text: 'Yes! We have a vegetarian set lunch.', minutesAgo: 21 * H - 5, status: 'read' },
      { kind: 'in', text: 'Great, thanks', minutesAgo: 21 * H - 10 },
    ],
  }, staffId)
  ids.closed = insertConversation({
    restaurant: A, phone: '+999550000103', name: '', unread: 0,
    messages: [
      { kind: 'in', text: '聽日幾點開門？', minutesAgo: 30 * H },
      { kind: 'out', automated: true, text: '我們每日 7:00 開門。', minutesAgo: 30 * H - 1, status: 'delivered' },
    ],
  }, staffId)
  ids.failed = insertConversation({
    restaurant: A, phone: '+999550000104', name: 'Bartholomew-Alexander Montgomery-Featherstonehaugh III of Kowloon Tong', unread: 0, handoff: 'staff_reply',
    messages: [
      { kind: 'in', text: 'Is my table for Friday confirmed?', minutesAgo: 3 * H },
      { kind: 'out', staff: true, text: 'Let me check that for you now.', minutesAgo: 3 * H - 2, status: 'failed', statusError: '131026 kapso_send_error' },
    ],
  }, staffId)
  ids.resolved = insertConversation({
    restaurant: A, phone: '+999550000105', name: 'Amy Lee', member: 'Amy Lee', unread: 0, resolvedMinutesAgo: 4 * H,
    messages: [
      { kind: 'in', text: 'Lost my umbrella yesterday', minutesAgo: 6 * H },
      { kind: 'out', staff: true, text: 'We found it, it is at the front desk.', minutesAgo: 5 * H, status: 'read' },
    ],
  }, staffId)
  ids.other = insertConversation({
    restaurant: B, phone: '+999550000201', name: 'B Diner (never visible to A)', unread: 4,
    messages: [{ kind: 'in', text: 'Restaurant B only', minutesAgo: 30 }],
  }, otherId)
  psql(`INSERT INTO consent_records (restaurant_id, phone_e164, category, status, consent_grade, source, captured_at)
        VALUES (${q(A)}, '+999550000103', 'marketing', 'opted_in', 'strong', 'manual', now() - interval '10 days')`)

  const body = (text: string) => ({ type: 'BODY', text })
  template(A, 'order_ready', 'UTILITY', 'approved', [body('你好 {{name}}，你的訂單 {{code}} 已準備好，請到櫃台取餐。')])
  template(A, 'table_reminder', 'UTILITY', 'approved', [body('{{name}}，提提你今晚 {{time}} 的訂座。')])
  template(A, 'member_offer', 'MARKETING', 'approved', [body('{{name}}，會員本週可享九折優惠。')])
  template(A, 'weekend_promo', 'MARKETING', 'pending', [body('週末下午茶買一送一！')])
  template(A, 'menu_photo', 'UTILITY', 'approved', [{ type: 'HEADER', format: 'IMAGE' }, body('今日新菜式')])

  mkdirSync(CRED_DIR, { recursive: true, mode: 0o700 })
  const credFile = join(CRED_DIR, 'staff.env')
  writeFileSync(credFile, `INBOX_W2_STAFF_EMAIL=${STAFF_EMAIL}\nINBOX_W2_OTHER_EMAIL=${OTHER_EMAIL}\nINBOX_W2_PASSWORD=${password}\nINBOX_W2_RESTAURANT_A=${A}\nINBOX_W2_RESTAURANT_B=${B}\n`, { mode: 0o600 })
  chmodSync(credFile, 0o600)
  writeFileSync(join(CRED_DIR, 'conversations.json'), JSON.stringify(ids, null, 2), { mode: 0o600 })
  console.log(`inbox-w2-seed: seeded restaurants A and B, ${Object.keys(ids).length} conversations; logins in ${credFile}`)
}

async function main() {
  if (process.argv[2] === 'cleanup') {
    cleanup()
    await deleteUser(STAFF_EMAIL)
    await deleteUser(OTHER_EMAIL)
    console.log('inbox-w2-seed: removed the seed restaurants and logins')
  } else {
    await seed()
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'inbox-w2-seed failed')
  process.exit(1)
})
