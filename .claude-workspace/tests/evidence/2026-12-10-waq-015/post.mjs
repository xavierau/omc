// Usage: node post.mjs <text> <wamid>  — signed Kapso/Meta inbound to the local app.
import crypto from 'node:crypto'
const [text, wamid] = process.argv.slice(2)
const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA-LOCAL', changes: [{ field: 'messages', value: {
  messaging_product: 'whatsapp',
  metadata: { phone_number_id: 'pn-waq015-local', display_phone_number: '85230000015' },
  contacts: [{ profile: { name: 'Chan Tai Man 陳大文' }, wa_id: '85291500015' }],
  messages: [{ id: wamid, from: '85291500015', type: 'text', text: { body: text }, timestamp: String(Math.floor(Date.now() / 1000)) }],
} }] }] })
const sig = crypto.createHmac('sha256', process.env.KAPSO_WEBHOOK_SECRET).update(body).digest('hex')
const res = await fetch(`http://127.0.0.1:${process.env.PORT}/api/webhooks/whatsapp`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-signature': sig }, body,
})
console.log(`POST "${text}" ${wamid} -> ${res.status} ${await res.text()}`)
