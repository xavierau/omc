// INBOX-003 W1a walk: a fake Kapso media API on 127.0.0.1:4010 (the app points
// INBOX_MEDIA_KAPSO_BASE_URL here) plus a "hostile" trap on 127.0.0.1:4011
// that must never be hit (a URL planted in the webhook payload). Synthetic
// media only. Logs method + path per request, never headers.
//   node scripts/inbox-003-w1a-fake-kapso.mjs
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'

const pad = (head, size, tail = []) => {
  const b = Buffer.alloc(size, 0x11)
  Buffer.from(head).copy(b, 0)
  Buffer.from(tail).copy(b, size - tail.length)
  return b
}
const ascii = (s) => [...s].map((c) => c.charCodeAt(0))
// A structural JPEG (SOI, APP0, SOS, filler, EOI) with a 37-byte trailer after EOI (W1a-fix1 F7).
const jpeg = (size) => {
  const head = [0xff, 0xd8, 0xff, 0xe0, 0, 16, ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0]
  return pad(head, size, [0xff, 0xd9, ...Array.from({ length: 37 }, (_, i) => (i % 2 ? 0x42 : 0x00))])
}
const MEDIA = {
  'km-photo-0001': { mime: 'image/jpeg', bytes: jpeg(48_213) },
  // W1a-fix1 walk steps 7-8: a job lost in Redis, and Redis down at the webhook.
  'km-lost-0001': { mime: 'image/jpeg', bytes: jpeg(31_337) },
  'km-down-0001': { mime: 'image/jpeg', bytes: jpeg(27_182) },
  'km-voice-0001': { mime: 'audio/ogg; codecs=opus', bytes: pad([...ascii('OggS'), 0, 2], 23_456) },
  'km-svg-0001': { mime: 'image/jpeg', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') },
  'km-broken-0001': { mime: 'image/jpeg', status: 500, bytes: Buffer.alloc(0) },
}
const log = (side, req, status) => console.log(JSON.stringify({ at: new Date().toISOString(), side, method: req.method, path: req.url, status }))

createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:4010')
  const meta = url.pathname.match(/^\/v[\d.]+\/([\w-]+)$/)
  const file = url.pathname.match(/^\/files\/([\w-]+)$/)
  const id = (meta ?? file)?.[1]
  const m = id ? MEDIA[id] : undefined
  if (!m) { log('kapso', req, 404); res.writeHead(404).end('{}'); return }
  if (meta) {
    const body = { id, url: `http://127.0.0.1:4010/files/${id}`, mime_type: m.mime, sha256: createHash('sha256').update(m.bytes).digest('hex'), file_size: String(m.bytes.length), messaging_product: 'whatsapp' }
    log('kapso', req, 200)
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    return
  }
  const status = m.status ?? 200
  log('kapso', req, status)
  res.writeHead(status, { 'content-type': 'application/octet-stream' }).end(status === 200 ? m.bytes : '')
}).listen(4010, '127.0.0.1', () => console.log('fake-kapso on 127.0.0.1:4010'))

createServer((req, res) => {
  log('HOSTILE-TRAP-HIT', req, 418)
  res.writeHead(418).end()
}).listen(4011, '127.0.0.1', () => console.log('hostile trap on 127.0.0.1:4011'))
