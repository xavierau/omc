import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
// BOOK-019 local walk driver (fake data only; helpers from BOOK-014 W4's walk.mjs). Headless Chromium over CDP;
// screenshots + the ui-layout-audit script per screen; writes walk-steps-<tag>.json.
//   node walk.mjs <locale> <width> <password-file>   (dev server on 3130 with NEXT_PUBLIC_DEFAULT_LOCALE=<locale>)
// Seed first (seed-walk.sh): dining time 90, 每個時段最多 8, Sat 2026-12-05 12:00×4 + 12:30×4.

const [locale, widthArg, passwordFile] = process.argv.slice(2)
const password = fs.readFileSync(passwordFile, 'utf8').trim()
const W = Number(widthArg)
const phone = W < 600
const H = phone ? 844 : 900
const OUT = path.dirname(new URL(import.meta.url).pathname)
const BASE = 'http://localhost:3130'
const RID = '19191919-1919-4919-8919-191919191919'
const TOKEN = 'walkbook019diner0000000000000000000000000000001'
const PUBLIC_ID = 'walk-book019-public-id-0001'
const DAY = '2026-12-05'
const CHROME = `${os.homedir()}/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const AUDIT = fs.readFileSync(`${os.homedir()}/.claude/skills/ui-layout-audit/layout-audit.js`, 'utf8')
const PORT = 9500 + (W % 97) + (locale === 'en' ? 1 : 0)
const tag = `${locale === 'en' ? 'en' : 'zh'}-${W}`
const steps = []

const sql = (q) => execFileSync('psql', ['-X', '-h', '127.0.0.1', '-p', '55722', '-U', 'postgres', '-d', 'postgres', '-Atc', q], { env: { ...process.env, PGPASSWORD: 'postgres' } }).toString().trim()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b19-'))
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${dir}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' })
let target
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200)
  try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page') } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let seq = 0
const pending = new Map()
const consoleErrors = []
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params.exceptionDetails.exception?.description?.slice(0, 300) ?? m.params.exceptionDetails.text)
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300))
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') consoleErrors.push(`log: ${m.params.entry.text.slice(0, 200)} ${m.params.entry.url ?? ''}`)
})
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
const evaluate = async (expression) => {
  const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (res.result?.exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${res.result.exceptionDetails.exception?.description ?? res.result.exceptionDetails.text}`)
  return res.result?.result?.value
}
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: phone ? 2 : 1, mobile: false })

const q = (sel) => `([...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getClientRects().length > 0) ?? null)`
const exists = (sel) => evaluate(`!!${q(sel)}`)
async function waitFor(sel, ms = 20000) {
  for (let t = 0; t < ms; t += 200) { if (await exists(sel)) return; await sleep(200) }
  throw new Error(`timeout waiting for ${sel}`)
}
async function goto(url, sel) {
  await send('Page.navigate', { url: BASE + url }); await sleep(800)
  if (sel) await waitFor(sel, 90000)
  await sleep(800)
}
async function click(sel) {
  await waitFor(sel)
  const r = await evaluate(`(() => { const e = ${q(sel)}; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1, pointerType: 'mouse' })
  await sleep(600)
}
async function type(sel, text) {
  await click(sel)
  await evaluate(`(() => { const e = ${q(sel)}; e.select?.(); })()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
  if (text) await send('Input.insertText', { text })
  await sleep(500)
}
const text = (sel) => evaluate(`(${q(sel)}?.innerText ?? '').trim()`)
const attr = (sel, a) => evaluate(`${q(sel)}?.getAttribute(${JSON.stringify(a)}) ?? null`)
const url = () => evaluate('location.pathname + location.search')
async function shot(name, note) {
  await sleep(600)
  const audit = await evaluate(AUDIT).catch((e) => ({ error: String(e) }))
  await evaluate('window.scrollTo(0,0)').catch(() => {})
  const file = `${name}-${tag}.jpeg`
  const img = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70, captureBeyondViewport: true, clip: await evaluate(`({ x: 0, y: 0, width: ${W}, height: Math.min(document.documentElement.scrollHeight, 4000), scale: 1 })`) })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(img.result.data, 'base64'))
  const blocking = (audit?.findings ?? []).filter((f) => f.sev === 'blocking')
  const warnings = (audit?.findings ?? []).filter((f) => f.sev === 'warning').map((f) => `${f.check}: ${String(f.el).slice(0, 90)} | ${String(f.detail).slice(0, 120)}`)
  steps.push({ step: name, note, file, url: await url(), audit: audit?.summary ?? audit, blocking, warnings })
  console.log(`${file}  blocking=${audit?.summary?.blocking ?? '?'} warning=${audit?.summary?.warning ?? '?'}`)
}
const check = (name, ok, detail) => { steps.push({ check: name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail ?? ''}`) }
const json = async (method, p, body) => {
  const res = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, body: await res.json().catch(() => null) }
}

const TIMES = ['12:00', '12:30', '13:00', '13:30', '14:00', '14:30']
/** The diner page for DAY and a party: each lunch slot's data-state. */
async function dinerSlots(party) {
  await goto(`/b/${TOKEN}`, '[data-testid=booking-form]')
  await click(`[data-testid=booking-party-${party}]`)
  await click(`[data-testid=booking-day-${DAY}]`)
  await waitFor('[data-testid=booking-slot-1200]')
  const out = {}
  for (const t of TIMES) out[t] = await attr(`[data-testid=booking-slot-${t.replace(':', '')}]`, 'data-state')
  return out
}
const papTimes = async (party) => {
  const r = await json('GET', `/api/poppy/${PUBLIC_ID}/availability?from=${DAY}&days=1&party_size=${party}`)
  const day = (r.body?.dates ?? r.body?.days ?? [])[0] ?? r.body
  return { status: r.status, day, times: (day?.times ?? []).filter((t) => t <= '14:30') }
}
/** The staff day panel's lunch slots: "guests / limit" and the badge. */
async function staffSlots() {
  await goto('/dashboard/bookings?view=calendar', `[data-testid=bookings-calendar-day-${DAY}]`)
  await click(`[data-testid=bookings-calendar-day-${DAY}]`)
  await waitFor('[data-testid=bookings-capacity]')
  if ((await attr('[data-testid=bookings-capacity-period-Lunch-toggle]', 'aria-expanded')) !== 'true') await click('[data-testid=bookings-capacity-period-Lunch-toggle]')
  await waitFor('[data-testid=bookings-capacity-slot-1230-stop]')
  const out = {}
  for (const t of TIMES) {
    const id = `bookings-capacity-slot-${t.replace(':', '')}`
    const row = await evaluate(`(${q(`[data-testid=${id}-stop]`)}?.closest('li')?.innerText ?? '').replace(/\\s+/g, ' ').trim()`)
    out[t] = { row, full: await exists(`[data-testid=${id}-full]`) }
  }
  return out
}

try {
  // ---- A. Dining time 90 min, 每個時段最多 8 (seeded) ----------------------------------------------
  const d1 = await dinerSlots(2)
  check('/b party 2 (d=90): 12:00, 12:30, 13:00 full; 13:30, 14:00, 14:30 open',
    JSON.stringify(d1) === JSON.stringify({ '12:00': 'full', '12:30': 'full', '13:00': 'full', '13:30': 'open', '14:00': 'open', '14:30': 'open' }), JSON.stringify(d1))
  await shot('01-diner-seated-party2', '/b, Sat 5 Dec, party 2: 13:00 已滿 (12:00 and 12:30 tables still seated), 13:30 open')

  const post = await json('POST', `/api/b/${TOKEN}`, { date: DAY, time: '13:00', partySize: 2, name: 'Walk Diner', notes: null })
  check('/b POST 13:00 for 2 → 400 time full, first suggestion 13:30', post.status === 400 && post.body?.fields?.time === 'full' && post.body?.suggestedTimes?.[0]?.time === '13:30',
    JSON.stringify(post))
  check('/b POST refused: no row stored', sql(`select count(*) from booking_requests where restaurant_id='${RID}' and name='Walk Diner'`) === '0')

  const p1 = await papTimes(2)
  check('PAP availability party 2 agrees with /b (lunch: 13:30, 14:00, 14:30)', p1.status === 200 && JSON.stringify(p1.times) === JSON.stringify(['13:30', '14:00', '14:30']), JSON.stringify(p1))
  const papPost = await json('POST', `/api/poppy/${PUBLIC_ID}/bookings`, { phone: '+85291234568', name: 'Walk Agent', party_size: 2, date: DAY, time: '13:00' })
  check('PAP POST 13:00 for 2 → 400 full + suggestions starting 13:30', papPost.status === 400 && JSON.stringify(papPost.body).includes('full') && JSON.stringify(papPost.body?.suggested_times ?? papPost.body?.suggestedTimes ?? '').includes('13:30'),
    JSON.stringify(papPost).slice(0, 500))

  await goto('/login', 'input[type=email]')
  await type('input[type=email]', 'walk-book019@example.test')
  await type('input[type=password]', password)
  await click('button[type=submit]')
  await sleep(3500)

  const s1 = await staffSlots()
  check('staff calendar (d=90, number = load): 12:00, 12:30, 13:00 show 8 / 8 Full, 13:30 4 / 8, 14:00 0 / 8',
    ['12:00', '12:30', '13:00'].every((t) => s1[t].row.includes('8 / 8') && s1[t].full) && s1['13:30'].row.includes('4 / 8') && !s1['13:30'].full && s1['14:00'].row.includes('0 / 8'), JSON.stringify(s1))
  check('staff calendar agrees with /b on which slots are Full', TIMES.every((t) => s1[t].full === (d1[t] === 'full')), JSON.stringify(Object.fromEntries(TIMES.map((t) => [t, [s1[t].full, d1[t]]]))))
  await shot('02-staff-seated', 'Staff calendar, Sat 5 Dec, Lunch: seated guests per slot (8 at 12:30 and 13:00)')

  await goto('/dashboard/setup/bookings', '[data-testid=booking-settings-table-time]')
  const hints = { table: await evaluate(`(${q('[data-testid=booking-settings-table-time]')}?.previousElementSibling?.innerText ?? '').trim()`), slot: await text('#booking-settings-limit-slot-hint') }
  check('settings hints (AC-6) rewritten', locale === 'en'
    ? hints.table.startsWith('With a guests-per-time-slot limit') && hints.slot.startsWith('With a table time')
    : hints.table.includes('計作佔用座位') && hints.slot.includes('仍在座') && !hints.table.includes('只作顯示'), JSON.stringify(hints))
  await evaluate(`${q('[data-testid=booking-settings-table-time]')}.scrollIntoView({ block: 'center' })`)
  await sleep(400)
  {
    const img = await send('Page.captureScreenshot', { format: 'jpeg', quality: 75 })
    fs.writeFileSync(path.join(OUT, `03-settings-hints-table-time-${tag}.jpeg`), Buffer.from(img.result.data, 'base64'))
  }
  await evaluate(`${q('#booking-settings-limit-slot')}.scrollIntoView({ block: 'center' })`)
  await sleep(400)
  {
    const img = await send('Page.captureScreenshot', { format: 'jpeg', quality: 75 })
    fs.writeFileSync(path.join(OUT, `03-settings-hints-per-slot-${tag}.jpeg`), Buffer.from(img.result.data, 'base64'))
  }
  await shot('03-settings', 'Settings (訂座): the two rewritten hints beside 每枱用餐時間 and 每個時段最多')

  // ---- B. Dining time 不限: back to arrivals at the exact time -----------------------------------
  await click('[data-testid=booking-settings-table-time-none]')
  await click('[data-testid=booking-settings-save]')
  await waitFor('[data-testid=booking-settings-saved]', 20000)
  const stored = sql(`select booking_config->'bookingHours'->>'tableMinutes' from restaurants where id='${RID}'`)
  check('saved 不限 (tableMinutes null)', stored === '', `stored=${JSON.stringify(stored)}`)

  const s2 = await staffSlots()
  check('staff calendar (不限): 12:00 4 / 8, 12:30 4 / 8, 13:00 0 / 8, none Full',
    s2['12:00'].row.includes('4 / 8') && s2['12:30'].row.includes('4 / 8') && s2['13:00'].row.includes('0 / 8') && TIMES.every((t) => !s2[t].full), JSON.stringify(s2))
  await shot('04-staff-no-table-time', 'Staff calendar with 不限: arrivals per slot, as before BOOK-019')

  const d2 = await dinerSlots(2)
  check('/b party 2 (不限): every lunch slot open', TIMES.every((t) => d2[t] === 'open'), JSON.stringify(d2))
  const d2b = await dinerSlots(5)
  check('/b party 5 (不限): 12:00 and 12:30 full (4 + 5 > 8), others open',
    JSON.stringify(d2b) === JSON.stringify({ '12:00': 'full', '12:30': 'full', '13:00': 'open', '13:30': 'open', '14:00': 'open', '14:30': 'open' }), JSON.stringify(d2b))
  await shot('05-diner-no-table-time-party5', '/b with 不限, party 5: only the exact-time slots 12:00 and 12:30 are full')
  const p2 = await papTimes(2)
  check('PAP availability party 2 (不限) includes 12:00..14:30', JSON.stringify(p2.times) === JSON.stringify(TIMES), JSON.stringify(p2.times))
} catch (err) {
  check('walk ran to the end', false, String(err?.stack ?? err).slice(0, 400))
  await shot('99-error', 'where it stopped').catch(() => {})
} finally {
  const expected = consoleErrors.filter((e) => /status of 400/.test(e))
  const real = consoleErrors.filter((e) => !expected.includes(e))
  check('0 console errors', real.length === 0, JSON.stringify({ real: real.slice(0, 5), expected400: expected.length }))
  fs.writeFileSync(path.join(OUT, `walk-steps-${tag}.json`), JSON.stringify({ tag, steps, consoleErrors }, null, 2))
  ws.close(); chrome.kill()
}
