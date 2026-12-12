// INBOX-003 W1a: the media walk against this tree's LOCAL stack (app on
// :3150 from scripts/inbox-003-w1a-dev-app.sh, fake Kapso on :4010, hostile
// trap on :4011). Signed webhook POSTs → stored/failed media → the staff media
// route over real cookies → a real Storage prune. Prints a transcript (no
// keys, cookies or secrets; synthetic media, +999 phones).
//   set -a; . ~/.config/inbox-003-w1a/local-supabase.env; set +a
//   node scripts/inbox-003-w1a-walk.mjs > <evidence>/walk.log
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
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
const PHOTO = pad([0xff, 0xd8, 0xff, 0xe0], 48_213, [0xff, 0xd9])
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

console.log(`INBOX-003 W1a local walk ${new Date().toISOString()} run ${RUN}; app ${APP}; Supabase ${SB} (local); fake Kapso 127.0.0.1:4010; no REDIS_URL`)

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
const kapsoLog = readFileSync(join(process.cwd(), '.claude-workspace/tests/evidence/2026-12-12-inbox-003-w1a/fake-kapso.log'), 'utf8')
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

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
