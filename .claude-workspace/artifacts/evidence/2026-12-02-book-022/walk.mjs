import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
// BOOK-022 local walk driver (fake data only; helpers from BOOK-014 W4's walk.mjs). Headless Chromium over CDP;
// screenshots + the ui-layout-audit script per screen; writes walk-steps-<tag>.json.
//   node walk.mjs <locale> <width> <password-file>   (dev server on 3220 with NEXT_PUBLIC_DEFAULT_LOCALE=<locale>)
// Seed first (seed-walk.sh): see seed-walk.sql.

const [locale, widthArg, passwordFile] = process.argv.slice(2)
const password = fs.readFileSync(passwordFile, 'utf8').trim()
const W = Number(widthArg)
const phone = W < 600
const H = phone ? 844 : 900
const OUT = path.dirname(new URL(import.meta.url).pathname)
const BASE = 'http://localhost:3220'
const RID = '22222222-2222-4222-8222-222222222222'
const DAY = '2026-12-04'
const CHROME = `${os.homedir()}/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const AUDIT = fs.readFileSync(`${os.homedir()}/.claude/skills/ui-layout-audit/layout-audit.js`, 'utf8')
const PORT = 9600 + (W % 97) + (locale === 'en' ? 1 : 0)
const tag = `${locale === 'en' ? 'en' : 'zh'}-${W}`
const steps = []

const sql = (q) => execFileSync('psql', ['-X', '-h', '127.0.0.1', '-p', '55922', '-U', 'postgres', '-d', 'postgres', '-Atc', q], { env: { ...process.env, PGPASSWORD: 'postgres' } }).toString().trim()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b22-'))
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


const zh = locale !== 'en'
const idOf = (name, date, time) => sql(`select id from booking_requests where restaurant_id='${RID}' and booking_date='${date}' and name='${name}' and booking_time='${time}'`)
const tableOf = (id) => sql(`select coalesce(table_label, '<null>') from booking_requests where id='${id}'`)
const KAPSO = path.join(OUT, 'kapso-fake.jsonl')
const kapsoLines = () => (fs.existsSync(KAPSO) ? fs.readFileSync(KAPSO, 'utf8').split('\n').filter(Boolean).length : 0)
const ids = {
  chan12: idOf('陳生', DAY, '12:00'), chan19: idOf('陳生', DAY, '19:00'), ho19: idOf('Mr Ho', DAY, '19:00'),
  wong: idOf('黃小姐', DAY, '19:30'), lau: idOf('Walk-in Lau', DAY, '16:10'), cancelled: idOf('Cancelled Chan', DAY, '19:00'),
  closedStaff: idOf('Closed-day Staff', '2026-12-07', '13:00'), tam: idOf('Today Tam', '2026-12-02', '19:00'),
}
const rect = (sel) => evaluate(`(() => { const e = ${q(sel)}; if (!e) return null; const b = e.getBoundingClientRect(); return { top: Math.round(b.top + scrollY), left: Math.round(b.left), width: Math.round(b.width), height: Math.round(b.height) } })()`)
const count = (sel) => evaluate(`document.querySelectorAll(${JSON.stringify(sel)}).length`)
const toastText = () => text('[data-testid=booking-toast]')
const SAVED = zh ? '已儲存枱號' : 'Table saved'

async function setTable(id, value) {
  await click(`[data-testid=booking-row-${id}-table-edit]`)
  await type(`[data-testid=booking-row-${id}-table-input]`, value)
}

try {
  await goto('/login', 'input[type=email]')
  await type('input[type=email]', 'walk-book022@example.test')
  await type('input[type=password]', password)
  await click('button[type=submit]')
  await sleep(3500)
  const kapso0 = kapsoLines()
  let panelSummary = null

  // ---- A. Month (or the phone week strip) → Day ---------------------------------------------------------
  if (!phone) {
    await goto('/dashboard/bookings?view=calendar', `[data-testid=bookings-calendar-day-${DAY}-open]`)
    await shot('01-month', 'Month grid; the date number opens the Day view')
    await click(`[data-testid=bookings-calendar-day-${DAY}]`)
    await waitFor('[data-testid=bookings-day-panel]')
    panelSummary = await text('[data-testid=bookings-day-panel] header p')
    await click(`[data-testid=bookings-calendar-day-${DAY}-open]`)
  } else {
    await goto('/dashboard/bookings?view=calendar', `[data-testid=bookings-calendar-day-${DAY}]`)
    await click(`[data-testid=bookings-calendar-day-${DAY}]`)
    await waitFor('[data-testid=bookings-day-panel]')
    panelSummary = await text('[data-testid=bookings-day-panel] header p')
    await click('[data-testid=booking-day-open-day-view]')
  }
  await waitFor(`[data-testid=bookings-day-block-${ids.chan19}]`)
  check('month day → Day view on that date (?view=day, its bookings drawn)', (await url()).includes('view=day') && await exists('[data-testid=bookings-view-day][aria-pressed=true]'), await url())
  // Review finding 5: the Day view's summary equals the Calendar panel's, the diner's deposit hold (Hold Ng, 6) included.
  const daySummary = await text('[data-testid=bookings-day-view] header p')
  check('Day view summary equals the Calendar day panel’s (deposit hold included)', !!panelSummary && daySummary === panelSummary && /\b35\b/.test(daySummary), JSON.stringify({ panelSummary, daySummary }))

  // ---- B. Bands, totals = the capacity view, blocks, overlap, off-grid, Show cancelled ------------------
  const cap = await evaluate(`fetch('/api/dashboard/bookings/capacity?date=${DAY}').then((r) => r.json())`)
  const periodTexts = {}
  let totalsOk = cap.periods.length === 2
  for (const p of cap.periods) {
    const t = await text(`[data-testid=bookings-day-period-${p.key}-guests]`)
    periodTexts[p.key] = t
    if (!t.startsWith(`${p.guests} / ${p.limit}`)) totalsOk = false
    for (const s of p.slots) {
      const st = await text(`[data-testid=bookings-day-slot-${s.time.replace(':', '')}-guests]`)
      if (st !== `${s.guests} / ${s.limit}`) { totalsOk = false; periodTexts[s.time] = st }
    }
  }
  check('period bands 午市/晚市 show the capacity view’s numbers (meal guests / limit; every slot guests / limit)', totalsOk, JSON.stringify({ periodTexts, api: cap.periods.map((p) => [p.key, p.guests, p.limit, p.slots.map((s) => `${s.time}:${s.guests}/${s.limit}`).join(' ')]) }))
  const b19 = await rect(`[data-testid=bookings-day-block-${ids.chan19}]`)
  const h19 = await rect(`[data-testid=bookings-day-block-${ids.ho19}]`)
  check('overlapping 19:00 bookings sit side by side (same top, different left, each under half the width)', b19 && h19 && b19.top === h19.top && b19.left !== h19.left && b19.width < 0.5 * (await rect('[data-testid=bookings-day-timeline]')).width, JSON.stringify({ b19, h19 }))
  const lunch = await rect('[data-testid=bookings-day-period-午市]')
  const dinner = await rect('[data-testid=bookings-day-period-晚市]')
  const lau = await rect(`[data-testid=bookings-day-block-${ids.lau}]`)
  check('off-grid 16:10 staff booking keeps its hours open between lunch and dinner; one collapsed gap', lau && lau.top > lunch.top && lau.top < dinner.top && (await count('[data-testid=bookings-day-gap]')) === 1, JSON.stringify({ lunch, lau, dinner }))
  // Review finding 4: 晚市's header strip lies under the 16:10 block (16:10 + 120 min crosses 18:00); the block is on top.
  const onTop = await evaluate(`(() => {
    const blk = document.querySelector('[data-testid=bookings-day-block-${ids.lau}]'); blk.scrollIntoView({ block: 'center' })
    const h = document.querySelector('[data-testid="bookings-day-period-晚市"]').getBoundingClientRect(), b = blk.getBoundingClientRect()
    const y = Math.max(h.top, b.top) + (Math.min(h.bottom, b.bottom) - Math.max(h.top, b.top)) / 2
    const crosses = b.bottom > h.top + 1 && b.top < h.bottom - 1
    const hit = document.elementFromPoint(b.left + b.width / 2, y)?.closest('[data-testid^=bookings-day-block-]')?.getAttribute('data-testid')
    return { crosses, hit }
  })()`)
  check('a block crossing a period start is drawn over the period header and takes the click there', onTop.crosses && onTop.hit === `bookings-day-block-${ids.lau}`, JSON.stringify(onTop))
  const blockText = await text(`[data-testid=bookings-day-block-${ids.chan19}]`)
  check('block shows name, party, status and table', blockText.includes('陳生') && blockText.includes('T3') && blockText.includes(zh ? '已確認' : 'Confirmed') && blockText.includes(zh ? '4 位' : '4 pax'), JSON.stringify(blockText))
  const hiddenBefore = !(await exists(`[data-testid=bookings-day-block-${ids.cancelled}]`))
  await click('[data-testid=bookings-day-show-cancelled]')
  const shownAfter = await exists(`[data-testid=bookings-day-block-${ids.cancelled}]`)
  await shot('02-day-show-cancelled', 'Day view with Show cancelled on')
  await click('[data-testid=bookings-day-show-cancelled]')
  check('cancelled booking hidden by default, shown with Show cancelled, hidden again', hiddenBefore && shownAfter && !(await exists(`[data-testid=bookings-day-block-${ids.cancelled}]`)))
  await shot('02-day-view', 'Day view: 午市 and 晚市 bands, totals, overlapping 19:00 blocks, off-grid 16:10')

  // ---- C. Table from the Day view: 20-char error, clash warning, Save anyway, clear ----------------------
  await click(`[data-testid=bookings-day-block-${ids.wong}]`)
  await waitFor('[data-testid=bookings-day-detail]')
  check('clicking a block opens the booking detail with its actions', await exists(`[data-testid=bookings-day-detail] [data-testid=booking-row-${ids.wong}]`))
  await setTable(ids.wong, 'X'.repeat(21))
  const tooLong = await exists(`[data-testid=booking-row-${ids.wong}-table-error]`)
  const saveDisabled = await evaluate(`${q(`[data-testid=booking-row-${ids.wong}-table-save]`)}?.disabled === true`)
  await shot('03-table-too-long', 'Table input: 21 characters, inline error, Save disabled')
  check('21 characters: inline 20-character error, Save disabled, nothing saved', tooLong && saveDisabled && tableOf(ids.wong) === '<null>', await text(`[data-testid=booking-row-${ids.wong}-table-error]`))
  await type(`[data-testid=booking-row-${ids.wong}-table-input]`, ' t3 ')
  await click(`[data-testid=booking-row-${ids.wong}-table-save]`)
  await waitFor(`[data-testid=booking-row-${ids.wong}-table-clash]`)
  const clashText = await text(`[data-testid=booking-row-${ids.wong}-table-clash]`)
  await shot('04-table-clash', 'Clash warning: T3 is also booked 19:00 for 陳生 (4)')
  check('clash warning names T3, 19:00, 陳生 and 4; nothing saved yet', clashText.includes('T3') && clashText.includes('19:00') && clashText.includes('陳生') && clashText.includes('4') && tableOf(ids.wong) === '<null>', JSON.stringify(clashText))
  await click(`[data-testid=booking-row-${ids.wong}-table-save-anyway]`)
  await waitFor(`[data-testid=bookings-day-block-${ids.wong}-table]`)
  const toast = await toastText()
  check('Save anyway saves (trimmed "t3"), toast "Table saved", block shows it', tableOf(ids.wong) === 't3' && toast.includes(SAVED), JSON.stringify({ db: tableOf(ids.wong), toast }))
  await shot('05-table-saved', 'Saved anyway: block shows the table; toast')
  await click(`[data-testid=bookings-day-block-${ids.chan12}]`)
  await waitFor(`[data-testid=booking-row-${ids.chan12}-table-edit]`)
  await setTable(ids.chan12, '')
  await click(`[data-testid=booking-row-${ids.chan12}-table-save]`)
  await sleep(1200)
  check('clearing T1 (empty) stores no table', tableOf(ids.chan12) === '<null>' && !(await exists(`[data-testid=bookings-day-block-${ids.chan12}-table]`)), tableOf(ids.chan12))
  check('no WhatsApp message for any table save', kapsoLines() === kapso0, `${kapso0} -> ${kapsoLines()}`)

  // ---- D. prev / next / today, and the 300-booking render ------------------------------------------------
  await evaluate(`(() => {
    window.__b22 = { start: performance.now(), done: null }
    const obs = new MutationObserver(() => {
      if (!window.__b22.done && document.querySelectorAll('[data-testid^=bookings-day-block-]:not([data-testid$=-table])').length === 300) { window.__b22.done = performance.now(); obs.disconnect() }
    })
    obs.observe(document.body, { childList: true, subtree: true })
  })()`)
  await click('[data-testid=bookings-day-next]')
  for (let i = 0; i < 100 && !(await evaluate('window.__b22.done')); i++) await sleep(100)
  const perf = await evaluate(`(() => {
    const ends = performance.getEntriesByType('resource').filter((e) => e.name.includes('2026-12-05')).map((e) => e.responseEnd)
    return { start: window.__b22.start, done: window.__b22.done, lastResponseEnd: Math.max(...ends), requests: ends.length }
  })()`)
  const renderMs = perf.done ? Math.round(perf.done - perf.lastResponseEnd) : null
  check('next day → Sat 5 Dec; 300 blocks drawn; last response → 300 blocks in the DOM under 200 ms', renderMs !== null && renderMs < 200, JSON.stringify({ ...perf, renderMs }))
  await shot('06-day-300', 'Sat 5 Dec: 300 bookings')
  await click('[data-testid=bookings-day-prev]')
  await waitFor(`[data-testid=bookings-day-block-${ids.chan19}]`)
  await click('[data-testid=bookings-day-today]')
  await waitFor(`[data-testid=bookings-day-block-${ids.tam}]`)
  check('prev → Fri 4 Dec; Today → Wed 2 Dec', await exists(`[data-testid=bookings-day-block-${ids.tam}]`))

  // ---- D2. Review finding 3: the capacity read for Thu 3 Dec fails → the error with Retry, no blocks; Retry draws it ----
  const errorsBefore = consoleErrors.length
  const onPaused = (ev) => { const m = JSON.parse(ev.data); if (m.method === 'Fetch.requestPaused') send('Fetch.failRequest', { requestId: m.params.requestId, errorReason: 'Failed' }) }
  ws.addEventListener('message', onPaused)
  await send('Fetch.enable', { patterns: [{ urlPattern: '*bookings/capacity?date=2026-12-03*', requestStage: 'Request' }] })
  await click('[data-testid=bookings-day-next]')
  await waitFor('[data-testid=bookings-day-error]')
  const errorState = { blocks: await count('[data-testid^=bookings-day-block-]'), timeline: await exists('[data-testid=bookings-day-timeline]') }
  await shot('10-day-capacity-error', 'Thu 3 Dec: the capacity read failed (forced) → error with Retry, no blocks')
  await send('Fetch.disable'); ws.removeEventListener('message', onPaused)
  await click('[data-testid=bookings-day-error] button')
  await waitFor('[data-testid=bookings-day-timeline]')
  const forced = consoleErrors.splice(errorsBefore).filter((e) => !e.includes('capacity?date=2026-12-03'))
  consoleErrors.push(...forced)
  check('capacity read failed: error with Retry and no blocks (no 不限 fallback); Retry draws the timeline', errorState.blocks === 0 && !errorState.timeline && await exists('[data-testid=bookings-day-timeline]'), JSON.stringify(errorState))

  // ---- E. A closed special date with a staff booking -----------------------------------------------------
  for (let i = 0; i < 4; i++) await click('[data-testid=bookings-day-next]')
  await waitFor('[data-testid=bookings-day-closed]')
  check('closed special date: "Closed today" and the staff booking still drawn, no bands', await exists(`[data-testid=bookings-day-block-${ids.closedStaff}]`) && (await count('[data-testid^=bookings-day-period-]')) === 0, await text('[data-testid=bookings-day-closed]'))
  await shot('07-day-closed', 'Mon 7 Dec (special date, closed): Closed today + one staff booking')

  // ---- F. Today: set a table inline ----------------------------------------------------------------------
  await goto('/dashboard/bookings?view=today', `[data-testid=booking-row-${ids.tam}-table-edit]`)
  await setTable(ids.tam, 'Bar 2')
  await click(`[data-testid=booking-row-${ids.tam}-table-save]`)
  await waitFor(`[data-testid=booking-row-${ids.tam}-table]`)
  check('Today: table set inline, shown on the row, saved', tableOf(ids.tam) === 'Bar 2' && (await text(`[data-testid=booking-row-${ids.tam}-table]`)).includes('Bar 2'), tableOf(ids.tam))
  await shot('08-today-table', 'Today view: table Bar 2 on Today Tam')

  // ---- G. Table view row shows the table -----------------------------------------------------------------
  await goto('/dashboard/bookings?view=table', `[data-testid=booking-row-${ids.wong}]`)
  check('Table view row shows the table', (await text(`[data-testid=booking-row-${ids.wong}-table]`)).includes('t3'))
  await shot('09-table-view', 'Table view: the table under the party size')
  check('no WhatsApp message at all during the walk', kapsoLines() === kapso0, `${kapso0} -> ${kapsoLines()}`)
} catch (e) {
  check('walk ran to the end', false, String(e?.stack ?? e).slice(0, 600))
} finally {
  const passed = steps.filter((s) => 'check' in s && s.ok).length
  const total = steps.filter((s) => 'check' in s).length
  console.log(`${tag}: ${passed}/${total} checks, console errors ${consoleErrors.length}`)
  fs.writeFileSync(path.join(OUT, `walk-steps-${tag}.json`), JSON.stringify({ tag, steps, consoleErrors }, null, 2))
  ws.close(); chrome.kill()
}
