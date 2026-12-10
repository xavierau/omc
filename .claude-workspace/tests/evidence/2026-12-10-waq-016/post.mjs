// Usage: node post.mjs <text> <wamid>  — signed Kapso/Meta inbound to the local app.
import crypto from 'node:crypto'
const [text, wamid, FROM] = process.argv.slice(2)
const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA-LOCAL', changes: [{ field: 'messages', value: {
  messaging_product: 'whatsapp',
  metadata: { phone_number_id: 'pn-waq016-local', display_phone_number: '85230000016' },
  contacts: [{ profile: { name: 'Walk Diner 016' }, wa_id: FROM }],
  messages: [{ id: wamid, from: FROM, type: 'text', text: { body: text }, timestamp: String(Math.floor(Date.now() / 1000)) }],
} }] }] })
const sig = crypto.createHmac('sha256', process.env.KAPSO_WEBHOOK_SECRET).update(body).digest('hex')
const res = await fetch(`http://127.0.0.1:${process.env.PORT}/api/webhooks/whatsapp`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-signature': sig }, body,
})
console.log(`POST "${text}" ${wamid} -> ${res.status} ${await res.text()}`)
