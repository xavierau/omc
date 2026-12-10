/* eslint-disable @typescript-eslint/no-require-imports -- a NODE_OPTIONS --require preload must be CommonJS */
// Local-only: trap every outbound call to api.kapso.ai. Logs it and answers
// like a successful Cloud API send. Nothing leaves the machine.
const fs = require('fs')
const LOG = process.env.KAPSO_TRAP_LOG
const realFetch = globalThis.fetch
let n = 0
globalThis.fetch = async function trapped(input, init) {
  const url = typeof input === 'string' ? input : input?.url ?? String(input)
  if (!url.includes('api.kapso.ai')) return realFetch(input, init)
  n += 1
  let body = init?.body
  try { body = JSON.parse(body) } catch {}
  fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), method: init?.method ?? 'GET', url, body }) + '\n')
  return new Response(JSON.stringify({
    messaging_product: 'whatsapp',
    contacts: [{ input: 'x', wa_id: 'x' }],
    messages: [{ id: `wamid.trapped.${Date.now()}.${n}` }],
  }), { status: 200, headers: { 'content-type': 'application/json' } })
}
