// INBOX-003 W1a: the media walk against this tree's LOCAL stack (app on
// :3150 from scripts/inbox-003-w1a-dev-app.sh, fake Kapso on :4010, hostile
// trap on :4011). Signed webhook POSTs → stored/failed media → the staff media
// route over real cookies → a real Storage prune. Prints a transcript (no
// keys, cookies or secrets; synthetic media, +999 phones).
//   set -a; . ~/.config/inbox-003-w1a/local-supabase.env; set +a
//   node scripts/inbox-003-w1a-walk.mjs > <evidence>/walk.log
// W1a-fix1: W1A_EVIDENCE names the evidence dir (fake-kapso.log is read from
// it). With W1A_REDIS_PORT (a private redis-server; the app started with
// W1A_REDIS_URL) the walk runs the BullMQ path: it starts and stops the worker
// itself (worker.log) and adds step 7 (worker stopped + the Redis job lost →
// the stale-pending sweep) and step 8 (Redis down at the webhook → the webhook
// routes the photo once; the sweep later stores it without a second route).
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { openSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const DIR = join(homedir(), '.config', 'inbox-003-w1a')
const secret = (f) => readFileSync(join(DIR, f), 'utf8').trim()
const APP = process.env.W1A_APP ?? 'http://localhost:3150'
const SB = process.env.NEXT_PUBLIC_SUPABASE_URL
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(SB ?? '')) throw new Error('walk: refusing a non-local Supabase')
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const A = 'a3a3a3a3-0000-4000-8000-00000000a113'
const PNID = 'inbox-003-w1a-pnid-a'
const RUN = randomBytes(3).toString('hex')
const EVIDENCE = process.env.W1A_EVIDENCE ?? '.claude-workspace/tests/evidence/2026-12-12-inbox-003-w1a'
const REDIS_PORT = process.env.W1A_REDIS_PORT ?? null

const psql = (sql) => execFileSync('psql', ['-X', '-h', '127.0.0.1', '-p', process.env.PGPORT ?? '56152', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim()
const sha = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16)
let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
}
const step = (s) => console.log(`\n== ${s}`)

const pad = (head, size, tail = []) => {
  const b = Buffer.alloc(size, 0x11)
  Buffer.from(head).copy(b, 0)
  Buffer.from(tail).copy(b, size - tail.length)
  return b
}
const ascii = (str) => [...str].map((c) => c.charCodeAt(0))
// The fake Kapso's photo: a structural JPEG with a 37-byte trailer after EOI (W1a-fix1 F7).
const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0, 0, 16, ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0]
const PHOTO = pad(JPEG_HEAD, 48_213, [0xff, 0xd9, ...Array.from({ length: 37 }, (_, i) => (i % 2 ? 0x42 : 0x00))])
const VOICE = pad([0x4f, 0x67, 0x67, 0x53, 0, 2], 23_456)

async function webhook(wamid, phone, message) {
  const body = JSON.stringify({
    message: { id: wamid, from: phone, timestamp: String(Math.floor(Date.now() / 1000)), ...message, kapso: { direction: 'inbound', media_url: 'http://127.0.0.1:4011/kapso-media-url' } },
    conversation: { phone_number_id: PNID, contact_name: 'Zoë Ñandú-Østergård' },
  })
  const sig = createHmac('sha256', secret('webhook-secret')).update(body).digest('hex')
  const t0 = performance.now()
  const res = await fetch(`${APP}/api/webhooks/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-signature': sig }, body })
  const ms = Math.round(performance.now() - t0)
  await res.text()
  console.log(`curl -X POST ${APP}/api/webhooks/whatsapp  [${message.type}, wamid ${wamid}]  → ${res.status} in ${ms} ms`)
  return { status: res.status, ms }
}

const row = (wamid) => {
  const out = psql(`SELECT row_to_json(r) FROM (SELECT id, message_type, media_kind, media_status, media_mime, media_bytes, media_key_id IS NOT NULL AS has_key, media_routed_at IS NOT NULL AS routed, body_ciphertext IS NOT NULL AS has_body FROM inbox_messages WHERE restaurant_id = '${A}' AND provider_message_id = '${wamid}') r`)
  return out ? JSON.parse(out) : null
}

async function until(pred, ms = 30_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = pred()
    if (v) return v
    await new Promise((r) => setTimeout(r, 250))
  }
  return pred()
}

async function media(id, cookie, query = '') {
  const res = await fetch(`${APP}/api/dashboard/inbox/media/${id}${query}`, { headers: cookie ? { cookie } : {} })
  const bytes = Buffer.from(await res.arrayBuffer())
  const h = Object.fromEntries([...res.headers].filter(([k]) => ['content-type', 'cache-control', 'x-content-type-options', 'content-disposition'].includes(k)).sort())
  console.log(`curl ${cookie ? '-b <staff cookie> ' : ''}${APP}/api/dashboard/inbox/media/${id}${query}  → ${res.status} ${JSON.stringify(h)} ${res.headers.get('content-type')?.includes('json') ? bytes.toString() : `${bytes.length} bytes sha256:${sha(bytes)}`}`)
  return { status: res.status, h, bytes }
}

async function storage(path, key, pub = false) {
  const res = await fetch(`${SB}/storage/v1/object/${pub ? 'public/' : ''}inbox-media/${path}`, { headers: { apikey: key, authorization: `Bearer ${key}` } })
  return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) }
}

const cookieA = secret('cookie-a.txt')
const cookieB = secret('cookie-b.txt')
const phone = (n) => `99955${RUN.slice(0, 3).replace(/\D/g, '0').padEnd(3, '0')}${String(n).padStart(3, '0')}`.slice(0, 11)
const W = { photo: `wamid.w1a-photo-${RUN}`, voice: `wamid.w1a-voice-${RUN}`, svg: `wamid.w1a-svg-${RUN}`, broken: `wamid.w1a-broken-${RUN}` }
const CAPTION = '呢個套餐幾錢？🍜 W1A-CAPTION'

console.log(`INBOX-003 W1a local walk ${new Date().toISOString()} run ${RUN}; app ${APP}; Supabase ${SB} (local); fake Kapso 127.0.0.1:4010; ${REDIS_PORT ? `Redis 127.0.0.1:${REDIS_PORT} + worker (BullMQ)` : 'no REDIS_URL'}`)

// ── W1a-fix1: the worker and Redis, when the walk runs the BullMQ path ─────────
const redis = (...args) => execFileSync('redis-cli', ['-p', REDIS_PORT, ...args], { encoding: 'utf8' }).trim()
const workerLog = () => { try { return readFileSync(join(EVIDENCE, 'worker.log'), 'utf8') } catch { return '' } }
let worker = null
async function startWorker() {
  const before = workerLog().split('[InboxMediaQueue] Worker started').length
  const fd = openSync(join(EVIDENCE, 'worker.log'), 'a')
  worker = spawn('sh', ['scripts/inbox-003-w1a-dev-app.sh', 'worker'], { env: { ...process.env, W1A_REDIS_URL: `redis://127.0.0.1:${REDIS_PORT}` }, stdio: ['ignore', fd, fd], detached: true })
  const up = await until(() => workerLog().split('[InboxMediaQueue] Worker started').length > before, 90_000)
  console.log(`worker started (pid ${worker.pid}): ${up ? 'ready' : 'NOT READY'}`)
  return up
}
async function stopWorker() {
  if (!worker) return
  const exited = new Promise((r) => worker.once('exit', r))
  process.kill(-worker.pid, 'SIGTERM')
  await Promise.race([exited, new Promise((r) => setTimeout(r, 15_000))])
  console.log('worker stopped')
  worker = null
}
const appLog = () => readFileSync(join(EVIDENCE, 'app.log'), 'utf8') + workerLog()
const routedLines = (wamid) => appLog().split('\n').filter((l) => l.includes('"inbox.media_route"') && l.includes(wamid) && l.includes('"routed"')).length
const fallbackLines = (wamid) => readFileSync(join(process.cwd(), 'logs', `webhook-${new Date().toISOString().slice(0, 10)}.log`), 'utf8').split('\n').filter((l) => l.includes('handler.media_fallback') && l.includes(wamid)).length
const outCount = (wamid) => psql(`SELECT count(*) FROM inbox_messages o WHERE o.kind = 'out' AND o.conversation_id = (SELECT conversation_id FROM inbox_messages WHERE restaurant_id = '${A}' AND provider_message_id = '${wamid}')`)
if (REDIS_PORT) check('worker up before the walk (BullMQ path)', await startWorker())

step('1. webhook: pilot photo (caption + a hostile link) answers before the download')
const p = await webhook(W.photo, phone(1), { type: 'image', image: { id: 'km-photo-0001', mime_type: 'image/jpeg', sha256: 'x', caption: CAPTION, link: 'http://127.0.0.1:4011/steal' } })
check('photo POST → 200', p.status === 200)
const pending = row(W.photo)
console.log(`row right after the POST: ${JSON.stringify(pending)}`)
check('row stored with media_kind image and the caption as the (sealed) body', pending?.media_kind === 'image' && pending?.has_body === true)

step('2. webhook: voice note, SVG declared jpeg, Kapso 500, duplicate photo')
check('voice POST → 200', (await webhook(W.voice, phone(2), { type: 'audio', audio: { id: 'km-voice-0001', mime_type: 'audio/ogg; codecs=opus', voice: true } })).status === 200)
check('svg POST → 200', (await webhook(W.svg, phone(3), { type: 'image', image: { id: 'km-svg-0001', mime_type: 'image/jpeg' } })).status === 200)
check('broken POST → 200', (await webhook(W.broken, phone(4), { type: 'image', image: { id: 'km-broken-0001', mime_type: 'image/jpeg' } })).status === 200)
check('duplicate photo POST → 200', (await webhook(W.photo, phone(1), { type: 'image', image: { id: 'km-photo-0001', mime_type: 'image/jpeg', caption: CAPTION } })).status === 200)

step('3. the media job (deferred past the response, no Redis)')
const photo = await until(() => { const r = row(W.photo); return r?.media_status === 'stored' && r.routed ? r : null })
const voice = await until(() => { const r = row(W.voice); return r?.media_status === 'stored' && r.routed ? r : null })
const svg = await until(() => { const r = row(W.svg); return r?.media_status === 'failed' && r.routed ? r : null })
const broken = await until(() => { const r = row(W.broken); return r?.media_status === 'failed' && r.routed ? r : null }, 40_000)
for (const [k, r] of Object.entries({ photo, voice, svg, broken })) console.log(`${k}: ${JSON.stringify(r)}`)
check('photo stored: image/jpeg, 48213 bytes, key id, routed once', photo?.media_mime === 'image/jpeg' && photo?.media_bytes === 48213 && photo?.has_key && photo?.routed)
check('voice stored: audio/ogg, 23456 bytes, no body', voice?.media_mime === 'audio/ogg' && voice?.media_bytes === 23456 && voice?.has_body === false)
check('SVG declared jpeg → failed (sniff)', svg?.media_status === 'failed')
check('Kapso 500 → failed after the retries', broken?.media_status === 'failed')
check('duplicate delivery → one row', psql(`SELECT count(*) FROM inbox_messages WHERE provider_message_id = '${W.photo}'`) === '1')
const kapsoLog = readFileSync(join(process.cwd(), EVIDENCE, 'fake-kapso.log'), 'utf8')
const brokenFetches = kapsoLog.split('\n').filter((l) => l.includes('/files/km-broken-0001')).length
const photoFetches = kapsoLog.split('\n').filter((l) => l.includes('/files/km-photo-0001')).length
check('Kapso 500: 3 download attempts', brokenFetches === 3, `${brokenFetches}`)
check('photo downloaded once despite the duplicate delivery', photoFetches === 1, `${photoFetches}`)
check('hostile trap :4011 never hit', !kapsoLog.includes('HOSTILE-TRAP-HIT'))
check('no provider media id persisted', psql(`SELECT count(*) FROM inbox_messages m WHERE m.restaurant_id = '${A}' AND row_to_json(m)::text LIKE '%km-%'`) === '0')

step('4. storage: sealed at rest, private bucket')
const sealed = await storage(`${A}/${photo.id}`, SERVICE)
check('object at inbox-media/<restaurant>/<message> (service role)', sealed.status === 200, `${sealed.bytes.length} bytes`)
check('stored bytes are not the plaintext (sealed: iv+tag+ciphertext = +28 bytes)', !sealed.bytes.equals(PHOTO) && sealed.bytes.length === PHOTO.length + 28 && !sealed.bytes.includes(PHOTO.subarray(0, 64)))
const anonPub = await storage(`${A}/${photo.id}`, ANON, true)
const anonAuth = await storage(`${A}/${photo.id}`, ANON)
check('anon public URL refused', anonPub.status >= 400, `${anonPub.status}`)
check('anon object read refused', anonAuth.status >= 400, `${anonAuth.status}`)
check('bucket public = false', psql(`SELECT public::text FROM storage.buckets WHERE id = 'inbox-media'`) === 'false')

step('5. staff media route')
check('no session → 401', (await media(photo.id, null)).status === 401)
const okA = await media(photo.id, cookieA)
check("A's staff → 200 with the original bytes", okA.status === 200 && okA.bytes.equals(PHOTO))
check('exact headers inline', JSON.stringify(okA.h) === JSON.stringify({ 'cache-control': 'private, no-store', 'content-disposition': 'inline; filename="photo.jpg"', 'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff' }))
const dl = await media(photo.id, cookieA, '?download=1')
check('?download=1 → attachment', dl.h['content-disposition'] === 'attachment; filename="photo.jpg"')
const v = await media(voice.id, cookieA)
check('voice note → 200 audio/ogg, original bytes', v.status === 200 && v.h['content-type'] === 'audio/ogg' && v.bytes.equals(VOICE))
const b = await media(photo.id, cookieB)
check("restaurant B's admin with A's id → 404", b.status === 404 && b.bytes.toString() === '{"error":"not_found"}')
check('failed (sniff) → 404 media_failed', (await media(svg.id, cookieA)).bytes.toString() === '{"error":"media_failed"}')
check('failed (Kapso 500) → 404 media_failed', (await media(broken.id, cookieA)).bytes.toString() === '{"error":"media_failed"}')
const thread = await fetch(`${APP}/api/dashboard/inbox/${psql(`SELECT conversation_id FROM inbox_messages WHERE id = '${photo.id}'`)}`, { headers: { cookie: cookieA } })
const threadText = await thread.text()
const dto = JSON.parse(threadText).messages?.find((m) => m.id === photo.id)
console.log(`thread DTO for the photo: ${JSON.stringify({ type: dto?.type, text: dto?.text, media: dto?.media })}`)
check('thread DTO media = {kind, status, mime, bytes}; caption shown as text; no path/bucket/provider id', JSON.stringify(dto?.media) === JSON.stringify({ kind: 'image', status: 'stored', mime: 'image/jpeg', bytes: 48213 }) && dto?.text === CAPTION && !/inbox-media|km-photo|storage/.test(threadText))

step('6. prune on the real Storage API (91 days, orphans)')
psql(`UPDATE inbox_messages SET sent_at = now() - interval '91 days' WHERE id = '${photo.id}'`)
const orphanOld = `${A}/${randomUUID()}`
const orphanYoung = `${A}/${randomUUID()}`
for (const path of [orphanOld, orphanYoung]) {
  const res = await fetch(`${SB}/storage/v1/object/inbox-media/${path}`, { method: 'POST', headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, 'content-type': 'application/octet-stream' }, body: randomBytes(64) })
  check(`orphan uploaded (${path === orphanOld ? '25 h' : '23 h'})`, res.ok, `${res.status}`)
}
psql(`UPDATE storage.objects SET created_at = now() - interval '25 hours' WHERE bucket_id = 'inbox-media' AND name = '${orphanOld}';
      UPDATE storage.objects SET created_at = now() - interval '23 hours' WHERE bucket_id = 'inbox-media' AND name = '${orphanYoung}'`)
const prune = await fetch(`${APP}/api/cron/inbox-prune`, { method: 'POST', headers: { authorization: `Bearer ${secret('cron-secret')}` } })
console.log(`curl -X POST -H 'authorization: Bearer <CRON_SECRET>' ${APP}/api/cron/inbox-prune  → ${prune.status} ${await prune.text()}`)
check('prune → 200', prune.status === 200)
check('91-day photo: object deleted', (await storage(`${A}/${photo.id}`, SERVICE)).status >= 400)
check('91-day photo: fields nulled, status purged', JSON.stringify(row(W.photo) && { s: row(W.photo).media_status, m: row(W.photo).media_mime, b: row(W.photo).media_bytes, k: row(W.photo).has_key }) === JSON.stringify({ s: 'purged', m: null, b: null, k: false }))
check('media route on the purged photo → 404 media_purged', (await media(photo.id, cookieA)).bytes.toString() === '{"error":"media_purged"}')
check('recent voice note kept', (await storage(`${A}/${voice.id}`, SERVICE)).status === 200)
check('orphan 25 h deleted', (await storage(orphanOld, SERVICE)).status >= 400)
check('orphan 23 h kept', (await storage(orphanYoung, SERVICE)).status === 200)
await fetch(`${SB}/storage/v1/object/inbox-media`, { method: 'DELETE', headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: [orphanYoung] }) })

const cron = async () => {
  const res = await fetch(`${APP}/api/cron/inbox-prune`, { method: 'POST', headers: { authorization: `Bearer ${secret('cron-secret')}` } })
  const text = await res.text()
  console.log(`curl -X POST -H 'authorization: Bearer <CRON_SECRET>' ${APP}/api/cron/inbox-prune  → ${res.status} ${text}`)
  return { status: res.status, body: JSON.parse(text) }
}
const kapsoHits = (id) => readFileSync(join(process.cwd(), EVIDENCE, 'fake-kapso.log'), 'utf8').split('\n').filter((l) => l.includes(`/files/${id}`)).length

if (REDIS_PORT) {
  step('7. W1a-fix1: worker stopped and the Redis job lost → the stale-pending sweep re-enqueues it')
  const lost = `wamid.w1a-lost-${RUN}`
  await stopWorker()
  check('lost-photo POST → 200', (await webhook(lost, phone(7), { type: 'image', image: { id: 'km-lost-0001', mime_type: 'image/jpeg', caption: 'W1A-LOST' } })).status === 200)
  const lostRow = row(lost)
  const jobKey = `bull:inbox-media:inbox-media-${A}-${lostRow?.id}`
  check('row pending, not routed, the job waiting in Redis', lostRow?.media_status === 'pending' && !lostRow.routed && redis('EXISTS', jobKey) === '1')
  redis('FLUSHALL')
  check('Redis flushed: the job is gone', redis('EXISTS', jobKey) === '0')
  psql(`UPDATE inbox_messages SET created_at = now() - interval '11 minutes' WHERE id = '${lostRow.id}'`)
  const swept = await cron()
  check('cron → 200, the sweep re-enqueued the row', swept.status === 200 && swept.body.staleMediaRequeued >= 1)
  check('the job is back in Redis under the same job id', redis('EXISTS', jobKey) === '1')
  await startWorker()
  const lostDone = await until(() => { const r = row(lost); return r?.media_status === 'stored' && r.routed ? r : null })
  console.log(`lost: ${JSON.stringify(lostDone)}`)
  check('stored (image/jpeg, 31337 bytes) and routed', lostDone?.media_mime === 'image/jpeg' && lostDone?.media_bytes === 31337)
  await new Promise((r) => setTimeout(r, 1500))
  check('routed once (one inbox.media_route line, one automated reply)', routedLines(lost) === 1 && outCount(lost) === '1', `routes ${routedLines(lost)}, replies ${outCount(lost)}`)
  check('downloaded once', kapsoHits('km-lost-0001') === 1, `${kapsoHits('km-lost-0001')}`)

  step('8. W1a-fix1: Redis down at the webhook → answered fast, the photo routed by the webhook once; the sweep stores it later')
  const down = `wamid.w1a-down-${RUN}`
  await stopWorker()
  redis('SHUTDOWN', 'NOSAVE')
  const d = await webhook(down, phone(8), { type: 'image', image: { id: 'km-down-0001', mime_type: 'image/jpeg', caption: 'W1A-DOWN 幾錢?' } })
  check('down-photo POST → 200 within 4 s (the enqueue fails fast)', d.status === 200 && d.ms < 4000, `${d.ms} ms`)
  const downRow = row(down)
  check('row pending and routed by the webhook (claim taken), not the receipt path', downRow?.media_status === 'pending' && downRow.routed && fallbackLines(down) === 1)
  check('one automated reply', outCount(down) === '1', outCount(down))
  execFileSync('redis-server', ['--port', REDIS_PORT, '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no', '--daemonize', 'yes'])
  await until(() => { try { return redis('PING') === 'PONG' } catch { return false } }, 10_000)
  psql(`UPDATE inbox_messages SET created_at = now() - interval '11 minutes' WHERE id = '${downRow.id}'`)
  await new Promise((r) => setTimeout(r, 3000)) // the app's producer reconnects to the restarted Redis
  const swept2 = await cron()
  check('cron → 200, the sweep re-enqueued the row', swept2.status === 200 && swept2.body.staleMediaRequeued >= 1)
  await startWorker()
  const downDone = await until(() => { const r = row(down); return r?.media_status === 'stored' ? r : null })
  console.log(`down: ${JSON.stringify(downDone)}`)
  check('stored (27182 bytes) by the swept job', downDone?.media_bytes === 27182)
  await new Promise((r) => setTimeout(r, 1500))
  check('never routed a second time (no job route, still one reply)', routedLines(down) === 0 && outCount(down) === '1', `routes ${routedLines(down)}, replies ${outCount(down)}`)
  await stopWorker()
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
