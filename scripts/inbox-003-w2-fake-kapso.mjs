// INBOX-003 W2 walk: a fake Kapso media API on 127.0.0.1:4180 (the app points
// INBOX_MEDIA_KAPSO_BASE_URL here) serving the real synthetic files made by
// scripts/inbox-003-w2-media.sh. Media ids:
//   km-<file stem>            the file (e.g. km-photo-07 → photo-07.jpg, km-voice-ogg → voice.ogg)
//   km-slow-<tag>             photo-portrait.jpg, held until POST /__release/km-slow-<tag> (the pending state)
//   km-broken-image|audio     500 on download (→ media_status failed after W1a's retries)
// Logs method + path per request, never headers.
//   MEDIA_DIR=~/.config/inbox-003-w2/media node scripts/inbox-003-w2-fake-kapso.mjs
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const DIR = process.env.MEDIA_DIR ?? join(homedir(), '.config/inbox-003-w2/media')
const PORT = Number(process.env.FAKE_KAPSO_PORT ?? 4180)
const MIME = { jpg: 'image/jpeg', ogg: 'audio/ogg; codecs=opus', m4a: 'audio/mp4' }
const held = new Map()
const released = new Set()

function media(id) {
  if (id === 'km-broken-image') return { mime: 'image/jpeg', status: 500, bytes: Buffer.alloc(0) }
  if (id === 'km-broken-audio') return { mime: 'audio/ogg', status: 500, bytes: Buffer.alloc(0) }
  const file = id.startsWith('km-slow-') ? 'photo-portrait.jpg'
    : id === 'km-voice-ogg' ? 'voice.ogg' : id === 'km-voice-m4a' ? 'voice.m4a' : `${id.slice(3)}.jpg`
  const path = join(DIR, file)
  if (!/^[\w.-]+$/.test(file) || !existsSync(path)) return null
  return { mime: MIME[file.split('.').pop()], status: 200, bytes: readFileSync(path) }
}
const log = (req, status) => console.log(JSON.stringify({ at: new Date().toISOString(), method: req.method, path: req.url, status }))

function serveFile(req, res, id, m) {
  log(req, m.status)
  res.writeHead(m.status, { 'content-type': 'application/octet-stream' }).end(m.status === 200 ? m.bytes : '')
}

createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
  const release = url.pathname.match(/^\/__release\/(km-slow-[\w-]+)$/)
  if (release && req.method === 'POST') {
    released.add(release[1])
    for (const fn of held.get(release[1]) ?? []) fn()
    held.delete(release[1])
    log(req, 204)
    res.writeHead(204).end()
    return
  }
  const meta = url.pathname.match(/^\/v[\d.]+\/([\w-]+)$/)
  const file = url.pathname.match(/^\/files\/([\w-]+)$/)
  const id = (meta ?? file)?.[1]
  const m = id ? media(id) : null
  if (!m) { log(req, 404); res.writeHead(404).end('{}'); return }
  if (meta) {
    const body = { id, url: `http://127.0.0.1:${PORT}/files/${id}`, mime_type: m.mime, sha256: createHash('sha256').update(m.bytes).digest('hex'), file_size: String(m.bytes.length), messaging_product: 'whatsapp' }
    log(req, 200)
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    return
  }
  if (id.startsWith('km-slow-') && !released.has(id)) {
    held.set(id, [...(held.get(id) ?? []), () => serveFile(req, res, id, m)])
    console.log(JSON.stringify({ at: new Date().toISOString(), method: req.method, path: req.url, held: true }))
    return
  }
  serveFile(req, res, id, m)
}).listen(PORT, '127.0.0.1', () => console.log(`fake-kapso (W2) on 127.0.0.1:${PORT}, media from ${DIR}`))
