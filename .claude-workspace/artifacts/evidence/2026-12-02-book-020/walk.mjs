import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
// BOOK-020 local walk driver (fake data only; CDP helpers from BOOK-021's walk.mjs). Headless Chromium over CDP
// against `next dev -p 3205` (dev-run.sh) on the isolated b20 stack, "Walk Xmas Kitchen".
//   node walk.mjs <run: zh-HK|en> <password-file> [configure]
// configure: Settings → special date 2026-12-24 → More settings: the inline errors (seating outside the
// periods, limit out of range, per-slot above per-meal, deposit outside limits), then the Christmas settings
// (18:00/20:30, 2 h, limit 6, largest party 6, note, deposit HK$200/guest) saved. Every run, at 1280 and 390:
// the settings row summary, /b on 2026-12-24 (note, two seatings, 18:00 已滿, deposit line, too-large with 6),
// PAP availability (note), staff New booking on 2026-12-24 (deposit default from the date rule).

const [run, passwordFile, configure] = process.argv.slice(2)
const password = fs.readFileSync(passwordFile, 'utf8').trim()
const OUT = path.dirname(new URL(import.meta.url).pathname)
const BASE = 'http://localhost:3205'
const CHROME = `${os.homedir()}/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const AUDIT = fs.readFileSync(`${os.homedir()}/.claude/skills/ui-layout-audit/layout-audit.js`, 'utf8')
const PORT = 9720
const steps = []
const consoleErrors = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b20-'))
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
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params.exceptionDetails.exception?.description?.slice(0, 300) ?? m.params.exceptionDetails.text)
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300))
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') consoleErrors.push(`log: ${m.params.entry.text.slice(0, 200)} ${m.params.entry.url ?? ''}`)
})
const evaluate = async (expression) => {
  const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (res.result?.exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${res.result.exceptionDetails.exception?.description ?? res.result.exceptionDetails.text}`)
  return res.result?.result?.value
}
ws.addEventListener('close', () => { console.log('CDP socket closed'); process.exitCode = 1 })
const keepAlive = setInterval(() => {}, 1000)
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')

const q = (sel) => `([...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getClientRects().length > 0) ?? null)`
const exists = (sel) => evaluate(`!!${q(sel)}`)
const count = (sel) => evaluate(`document.querySelectorAll(${JSON.stringify(sel)}).length`)
async function waitFor(sel, ms = 20000) {
  for (let t = 0; t < ms; t += 200) { if (await exists(sel)) return; await sleep(200) }
  throw new Error(`timeout waiting for ${sel}`)
}
async function viewport(W) {
  const phone = W < 600
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: phone ? 844 : 900, deviceScaleFactor: phone ? 2 : 1, mobile: false })
}
async function goto(url, sel) {
  await send('Page.navigate', { url: url.startsWith('http') ? url : BASE + url }); await sleep(800)
  if (sel) await waitFor(sel, 120000)
  await sleep(1500)
}
async function click(sel) {
  await waitFor(sel)
  const r = await evaluate(`(() => { const e = ${q(sel)}; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1, pointerType: 'mouse' })
  await sleep(600)
}
async function type(sel, text) {
  await click(sel)
  if (text) await send('Input.insertText', { text })
  await sleep(400)
}
const url = () => evaluate('location.pathname + location.search')
async function shot(name, W, note, scrollTo) {
  if (scrollTo) await evaluate(`${q(scrollTo)}?.scrollIntoView({ block: 'start' })`).catch(() => {})
  await sleep(600)
  const audit = await evaluate(AUDIT).catch((e) => ({ error: String(e) }))
  const file = `${name}-${run}-${W}.jpeg`
  const metrics = await send('Page.getLayoutMetrics')
  const height = Math.min(Math.ceil(metrics.result.cssContentSize.height), 6000)
  const img = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70, captureBeyondViewport: true, clip: { x: 0, y: 0, width: W, height, scale: 1 } })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(img.result.data, 'base64'))
  const blocking = (audit?.findings ?? []).filter((f) => f.sev === 'blocking')
  steps.push({ step: name, width: W, note, file, url: await url(), audit: audit?.summary ?? audit, blocking })
  console.log(`${file}  blocking=${audit?.summary?.blocking ?? '?'} warning=${audit?.summary?.warning ?? '?'}`)
}
const log = (m) => console.log(`.. ${m}`)
const check = (name, ok, detail) => { steps.push({ check: name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail ?? ''}`) }

const TOKEN = 'b020walkXmas'.padEnd(43, 'A')
const PUBLIC_ID = 'b020walkPublicIdAAAAAAAAAAAAAA'
const XMAS = '2026-12-24'
const ROW = '[data-testid=booking-settings-special-0]'
const S0 = 'booking-settings-special-0'

/** React-controlled input/textarea: set through the native setter, then the input event. */
async function setValue(sel, value) {
  await waitFor(sel)
  await evaluate(`(() => { const e = ${q(sel)}; e.scrollIntoView({ block: 'center' });
    const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, ${JSON.stringify(value)});
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`)
  await sleep(250)
}
const text = (sel) => evaluate(`${q(sel)}?.innerText ?? null`)
async function openMore() {
  const open = await evaluate(`!!document.querySelector('[data-testid=${S0}-more]')?.open`)
  if (!open) await click(`[data-testid=${S0}-more] > summary`)
}
async function save() {
  await click('[data-testid=booking-settings-save]')
  for (let t = 0; t < 20000; t += 250) {
    if (await exists('[data-testid=booking-settings-saved], [data-testid=booking-settings-not-saved], [data-testid=booking-settings-error]')) break
    await sleep(250)
  }
  await sleep(800)
}
async function seatings(times) {
  for (let guard = 0; guard < 20 && (await count(`[data-testid=${S0}-seating-0-remove]`)) > 0; guard++) {
    await evaluate(`document.querySelector('[data-testid=${S0}-seating-0-remove]').click()`)
    await sleep(300)
  }
  for (let i = 0; i < times.length; i++) {
    await click(`[data-testid=${S0}-seating-add]`)
    await setValue(`[data-testid=${S0}-seating-${i}]`, times[i])
  }
}
const SETTINGS = '/dashboard/setup/bookings'

try {
  await viewport(1280)
  await goto('/login', 'input[type=email]')
  await type('input[type=email]', 'walk-book020@example.test')
  await type('input[type=password]', password)
  await click('button[type=submit]')
  await sleep(5000)

  if (configure === 'configure') {
    await goto(SETTINGS, ROW)
    await openMore()
    // Inline errors, round 1: seating outside the date periods, limit out of range, deposit below the minimum.
    await seatings(['18:00', '21:30'])
    await setValue(`[data-testid=${S0}-limit-slot]`, '1000')
    await click(`[data-testid=${S0}-deposit-kind-on]`)
    await setValue(`[data-testid=${S0}-deposit-amount]`, '3')
    await save()
    const e1 = {
      seatings: await text(`[data-testid=${S0}-seatings-error]`),
      limit: await text(`[data-testid=${S0}-limit-slot-error]`),
      deposit: await text(`[data-testid=${S0}-deposit-amount-error]`),
      saved: await exists('[data-testid=booking-settings-saved]'),
    }
    check('settings: seating outside periods → inline error', !!e1.seatings, e1.seatings)
    check('settings: limit out of range → inline error', !!e1.limit, e1.limit)
    check('settings: deposit outside limits → inline error', !!e1.deposit, e1.deposit)
    check('settings: nothing saved with errors', !e1.saved, '')
    await shot('01-settings-errors-a', 1280, 'seating 21:30, limit 1000, deposit HK$3 → inline errors', `[data-testid=${S0}-more]`)
    // Round 2: per-slot above the per-meal limit.
    log('round 2')
    await seatings(['18:00', '20:30'])
    await setValue(`[data-testid=${S0}-limit-slot]`, '30')
    await setValue(`[data-testid=${S0}-limit-meal]`, '20')
    await setValue(`[data-testid=${S0}-deposit-amount]`, '200')
    await save()
    const e2 = await text(`[data-testid=${S0}-limit-slot-error]`)
    check('settings: per-slot above per-meal → inline error', !!e2, e2)
    await shot('02-settings-errors-b', 1280, 'per slot 30 > per meal 20 → inline error', `[data-testid=${S0}-more]`)
    // The Christmas settings.
    log('christmas')
    await setValue(`[data-testid=${S0}-limit-slot]`, '6')
    await setValue(`[data-testid=${S0}-limit-meal]`, '')
    await click(`[data-testid=${S0}-table-time-120]`)
    await setValue(`[data-testid=${S0}-max-party]`, '6')
    await setValue(`[data-testid=${S0}-note-zh_hk]`, '聖誕夜只供應聖誕套餐（$888/位），兩輪入座：18:00 及 20:30。<b>請準時</b>')
    await setValue(`[data-testid=${S0}-note-en]`, 'Christmas Eve: set menu only ($888 per guest), two seatings: 18:00 and 20:30. See https://example.test/xmas')
    await setValue(`[data-testid=${S0}-deposit-from]`, '1')
    await save()
    check('settings: Christmas date saved', await exists('[data-testid=booking-settings-saved]'), await text('[data-testid=booking-settings-not-saved]'))
  }

  for (const W of [1280, 390]) {
    await viewport(W)
    await goto(SETTINGS, ROW)
    const summary = await text(`[data-testid=${S0}-summary]`)
    check(`settings ${W}: row summary`, !!summary && summary.includes('18:00 / 20:30'), summary)
    await shot('03-settings-row', W, 'special date row with its summary line', ROW)
    await openMore()
    await shot('04-settings-more', W, 'More settings opened', `[data-testid=${S0}-more]`)
    if (W === 1280) {
      // Review ruling 4: clear "from party size", pick No deposit, save → saved (a hidden field never blocks it).
      await setValue(`[data-testid=${S0}-deposit-from]`, '')
      await click(`[data-testid=${S0}-deposit-kind-off]`)
      await save()
      const offSaved = await exists('[data-testid=booking-settings-saved]')
      check('settings: cleared from-party-size then No deposit → saves', offSaved && !(await exists(`[data-testid=${S0}-deposit-error]`)), await text('[data-testid=booking-settings-not-saved]'))
      const offSummary = await text(`[data-testid=${S0}-summary]`)
      await shot('08-settings-no-deposit', W, 'No deposit after clearing from party size: saved', ROW)
      // Back to Deposit: the amount is kept, from party size back to 1; restore and save.
      await click(`[data-testid=${S0}-deposit-kind-on]`)
      await save()
      const back = await text(`[data-testid=${S0}-summary]`)
      check('settings: back to Deposit $200/guest from 1, saved', (await exists('[data-testid=booking-settings-saved]')) && /200/.test(back ?? ''), `${offSummary} → ${back}`)
    }

    // /b: party 4, the Christmas date.
    await goto(`/b/${TOKEN}`, '[data-testid=booking-form]')
    await click('[data-testid=booking-party-4]')
    await click(`[data-testid=booking-day-${XMAS}]`).catch(async () => {
      await click('[aria-label] svg.lucide-chevron-right').catch(() => {})
    })
    if (!(await exists('[data-testid=booking-slot-1800]'))) {
      await evaluate(`[...document.querySelectorAll('button')].find((b) => /下個月|Next month/.test(b.getAttribute('aria-label') ?? ''))?.click()`)
      await sleep(500)
      await click(`[data-testid=booking-day-${XMAS}]`)
    }
    const note = await text('[data-testid=booking-date-note]')
    const slots = await evaluate(`[...document.querySelectorAll('[data-testid^=booking-slot-]')].map((b) => b.dataset.testid + ':' + b.dataset.state)`)
    const line = await text('[data-testid=booking-deposit-line]')
    check(`/b ${W}: note above the times, literal`, !!note && note.includes('<b>請準時</b>'), note)
    check(`/b ${W}: only the two seatings, 18:00 已滿`, JSON.stringify(slots) === JSON.stringify(['booking-slot-1800:full', 'booking-slot-2030:open']), JSON.stringify(slots))
    check(`/b ${W}: the date deposit line (HK$800 for 4)`, !!line && line.includes('800'), line)
    await shot('05-b-xmas', W, '/b 2026-12-24, party 4', '[data-testid=booking-date-note]')
    // Review ruling 5: a time picked first, then the party grows past the date's largest.
    await click('[data-testid=booking-slot-2030]')
    await sleep(300)
    await click('[data-testid=booking-party-8]')
    await sleep(500)
    const tooLarge = await text('[data-testid=booking-date-too-large]')
    check(`/b ${W}: party 8 → too-large with 6`, !!tooLarge && tooLarge.includes('6'), tooLarge)
    const submit = await evaluate(`(() => { const b = document.querySelector('[data-testid=booking-submit]'); return b ? { disabled: b.disabled, text: b.innerText } : null })()`)
    const noLine = !(await exists('[data-testid=booking-deposit-line]'))
    check(`/b ${W}: party too large after a time was picked → submit disabled, never offers to pay, no deposit line`,
      !!submit && submit.disabled && !/HK\$|訂金|Pay|付/.test(submit.text) && noLine, JSON.stringify(submit))
    await shot('06-b-too-large', W, '/b 2026-12-24, party 8', '[data-testid=booking-date-too-large]')

    // Staff: New booking on the date → the deposit default from the date rule.
    await goto('/dashboard/bookings', '[data-testid=booking-new-button]')
    await click('[data-testid=booking-new-button]')
    await setValue('[data-testid=booking-form-phone]', '9123 0020')
    await setValue('[data-testid=booking-form-date]', XMAS)
    await sleep(1500)
    const dep = await evaluate(`document.querySelector('[data-testid=booking-form-deposit]')?.closest('label')?.innerText ?? null`)
    check(`staff ${W}: deposit default from the date rule (party 2 → HK$400)`, !!dep && dep.includes('400'), dep)
    await shot('07-staff-new', W, 'staff New booking on 2026-12-24', '[data-testid=booking-form-deposit]')
  }

  // PAP availability for the date carries the note (signed out, its own fetch).
  const res = await fetch(`${BASE}/api/poppy/${PUBLIC_ID}/availability?from=${XMAS}&days=1&party_size=2`)
  const json = await res.json()
  fs.writeFileSync(path.join(OUT, `pap-availability-${run}.json`), JSON.stringify(json, null, 2))
  check('PAP availability: note, seatings, largest party', res.status === 200 && !!json.dates?.[0]?.note?.en && json.dates[0].max_party_size === 6, JSON.stringify(json.dates?.[0]))
} catch (err) {
  check('walk ran to the end', false, String(err?.stack ?? err).slice(0, 400))
  await shot('99-error', 1280, 'where it stopped').catch(() => {})
} finally {
  // The invalid saves answer 400 on purpose (the inline-error steps); Chrome logs each as a resource error.
  const unexpected = consoleErrors.filter((e) => !/status of 400 \(Bad Request\) http:\/\/localhost:3205\/api\/dashboard\/settings\/booking/.test(e))
  check('0 unexpected console errors', unexpected.length === 0, JSON.stringify(unexpected.slice(0, 5)))
  fs.writeFileSync(path.join(OUT, `walk-steps-${run}.json`), JSON.stringify({ run, steps, consoleErrors }, null, 2))
  clearInterval(keepAlive); ws.close(); chrome.kill()
}
