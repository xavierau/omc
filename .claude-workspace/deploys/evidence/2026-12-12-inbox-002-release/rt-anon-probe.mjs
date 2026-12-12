// INBOX-002 W3 AC-PROD-RT: anon-only Realtime probe on PROD. No user token, no writes.
// Subscribes postgres_changes INSERT+UPDATE on inbox_live_signals filtered to the pilot restaurant
// (same shape as src/lib/inbox-live-channel.ts) and records every frame for 60 s. Prints no key.
// usage: node rt-anon-probe.mjs <tree-root>   (URL/anon key from <tree>/.env.production.local, never printed)
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const tree = process.argv[2]
const require = createRequire(`${tree}/package.json`)
const { createClient } = require('@supabase/supabase-js')
const env = Object.fromEntries(readFileSync(`${tree}/.env.production.local`, 'utf8').split('\n').filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^["']|["']$/g, '')] }))
const url = env.NEXT_PUBLIC_SUPABASE_URL, key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY
if (!url || !key) { console.log('missing url/anon key'); process.exit(2) }
const PILOT = '2e578557-e903-4b1d-877e-598b43956c39'
const t0 = Date.now(), ts = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`
const redact = (v) => JSON.stringify(v, (k, x) => (/token|apikey|key|jwt|authorization/i.test(k) && typeof x === 'string' ? `<redacted ${x.length}>` : x))
const frames = []
const logger = (kind, msg, data) => { if (kind === 'push' || kind === 'receive') frames.push(`${ts()} ${kind} ${msg} ${redact(data).slice(0, 600)}`) }
const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, realtime: { logger } })
console.log(`${new Date().toISOString()} probe start host=${new URL(url).host} role=anon (no session) filter=restaurant_id=eq.${PILOT}`)
const events = [], statuses = [], systems = []
let ch = sb.channel(`probe-anon-${Math.random().toString(36).slice(2, 8)}`)
for (const event of ['INSERT', 'UPDATE']) ch = ch.on('postgres_changes', { event, schema: 'public', table: 'inbox_live_signals', filter: `restaurant_id=eq.${PILOT}` }, (p) => events.push(`${ts()} ${p.eventType} kind=${p.new?.kind}`))
ch = ch.on('system', {}, (p) => systems.push(`${ts()} ${redact(p)}`))
ch.subscribe((s, err) => statuses.push(`${ts()} ${s}${err ? ' ' + err.message : ''}`))
await new Promise((r) => setTimeout(r, 60_000))
console.log(`${new Date().toISOString()} probe end (60 s)`)
console.log('== channel statuses'); statuses.forEach((l) => console.log(l))
console.log('== system messages'); systems.forEach((l) => console.log(l))
console.log(`== postgres_changes events: ${events.length}`); events.forEach((l) => console.log(l))
console.log('== raw frames (push/receive, tokens redacted)'); frames.forEach((l) => console.log(l))
const refused = systems.some((l) => /"extension":"postgres_changes"/.test(l) && /"status":"error"/.test(l))
const verdict = refused || events.length === 0 ? 'PASS' : 'FAIL'
console.log(`VERDICT ${verdict}: refused=${refused} events=${events.length}`)
await sb.removeChannel(ch); process.exit(verdict === 'PASS' ? 0 : 1)
