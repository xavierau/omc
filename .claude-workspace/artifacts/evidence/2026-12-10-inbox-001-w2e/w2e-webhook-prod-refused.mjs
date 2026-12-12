// INBOX-001 W2e AC-R2-5 (refusal half): the production build (next start) with WHATSAPP_PROVIDER=fake refuses webhooks.
// Creates one scratch restaurant (+ inbox switch row), deletes only it. Phones are +999.
import { createHmac, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
const BASE = process.argv[2] ?? 'http://localhost:3140'
const SECRET = 'inbox-w2-disabled' // KAPSO_WEBHOOK_SECRET set by scripts/inbox-w2-dev-app.sh
const psql = (sql) => execFileSync('psql', ['-X', '-h', '127.0.0.1', '-p', '55622', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim()
const RID = randomUUID()
const PNID = `8${String(Date.now()).slice(-9)}`
const phone = `+999${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
const masked = `${phone.slice(0, 4)}****${phone.slice(-2)}`
const results = []
const ids = []
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(detail)}`) }
async function post(payload, signature) {
  const body = JSON.stringify(payload)
  const res = await fetch(`${BASE}/api/webhooks/whatsapp`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-webhook-signature': signature ?? createHmac('sha256', SECRET).update(body).digest('hex') } })
  return { status: res.status, body: await res.json().catch(() => null) }
}
const v2 = (text) => ({
  message: { id: (ids.push(`wamid.${randomUUID()}`), ids[ids.length - 1]), from: phone.slice(1), timestamp: String(Math.floor(Date.now() / 1000)), kapso: { direction: 'inbound' }, type: 'text', text: { body: text } },
  conversation: { contact_name: 'W2e Diner', phone_number_id: PNID },
  phone_number_id: PNID,
})
try {
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id) VALUES ('${RID}', 'INBOX-001 W2e walk', 'inbox001-w2e-walk-${RID}', '+85230000115', '${PNID}')`)
  psql(`INSERT INTO inbox_enabled_restaurants (restaurant_id, note) VALUES ('${RID}', 'W2e AC-R2-5 walk')`)
  console.log(`scratch restaurant ${RID} (inbox ON), diner ${masked}`)
  const signed = await post(v2('hello from production with the fake'))
  check('NODE_ENV production + WHATSAPP_PROVIDER=fake → refused (500, nothing processed)', signed.status === 500, signed)
  const rows = psql(`SELECT count(*) FROM inbox_conversations WHERE restaurant_id = '${RID}'`)
  check('nothing landed in the inbox', rows === '0', rows)
} finally {
  psql(`DELETE FROM inbox_conversations WHERE restaurant_id = '${RID}'; DELETE FROM conversation_windows WHERE restaurant_id = '${RID}';
        DELETE FROM whatsapp_messages WHERE restaurant_id = '${RID}'; DELETE FROM members WHERE restaurant_id = '${RID}';
        DELETE FROM consent_records WHERE restaurant_id = '${RID}'; DELETE FROM events WHERE restaurant_id = '${RID}';
        DELETE FROM agent_messages WHERE restaurant_id = '${RID}'; DELETE FROM restaurants WHERE id = '${RID}';
        DELETE FROM processed_webhooks WHERE idempotency_key IN (${ids.map((i) => `'${i}'`).join(',') || "''"})`)
  console.log(`cleanup: restaurant rows left = ${psql(`SELECT count(*) FROM restaurants WHERE id = '${RID}'`)}`)
}
const failed = results.filter((r) => !r.ok).length
console.log(`${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
