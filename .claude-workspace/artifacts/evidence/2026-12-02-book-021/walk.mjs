import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
// BOOK-021 local walk driver (fake data only; CDP helpers from BOOK-016's walk.mjs). Headless Chromium over CDP;
// Settings → Booking and /b for "Walk Deposit Kitchen" (rule ON, Stripe account ACTIVE) at 1280 and 390 px,
// screenshots + the ui-layout-audit script per screen; writes walk-steps-<run>.json.
//   node walk.mjs <run: unset|listed|all> <expect: off|on> <password-file>   (dev server on 3211 via dev-run.sh)

const [run, expect, passwordFile] = process.argv.slice(2)
const password = fs.readFileSync(passwordFile, 'utf8').trim()
const on = expect === 'on'
const OUT = path.dirname(new URL(import.meta.url).pathname)
const BASE = 'http://localhost:3211'
const TOKEN = { unset: 'b021walkUnset', listed: 'b021walkListed', all: 'b021walkAll' }[run].padEnd(43, 'A')
const CHROME = `${os.homedir()}/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const AUDIT = fs.readFileSync(`${os.homedir()}/.claude/skills/ui-layout-audit/layout-audit.js`, 'utf8')
const PORT = 9721
const steps = []
const consoleErrors = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b21-'))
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
const check = (name, ok, detail) => { steps.push({ check: name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail ?? ''}`) }

const SETTINGS = '/dashboard/setup/bookings'
const SECTION = '[data-testid=booking-settings-section]'
const DEPOSIT_UI = '[data-testid^=booking-settings-payment], [data-testid^=booking-settings-deposit], [data-testid=booking-settings-payments]'
const DEPOSIT_TEMPLATE = '[data-testid^=booking-template-status-deposit_request]'
const B_DEPOSIT = '[data-testid=booking-deposit-terms], [data-testid=booking-deposit-line], [data-testid=booking-collection-deposit]'

try {
  await viewport(1280)
  await goto('/login', 'input[type=email]')
  await type('input[type=email]', 'walk-book021@example.test')
  await type('input[type=password]', password)
  await click('button[type=submit]')
  await sleep(5000)

  for (const W of [1280, 390]) {
    await viewport(W)
    // Settings → Booking (Simple mode: hours, then Payments + Deposit only while on, then the messages).
    await goto(SETTINGS, SECTION)
    await waitFor('[data-testid^=booking-template-status-received]', 60000)
    const depositUi = await count(DEPOSIT_UI)
    const depositTemplate = await count(DEPOSIT_TEMPLATE)
    const sectionText = await evaluate(`${q(SECTION)}.innerText`)
    check(`Settings → Booking ${W}: Payments/Deposit blocks ${on ? 'shown' : 'absent'}`, on ? depositUi > 0 : depositUi === 0, `deposit testids=${depositUi}`)
    check(`Settings → Booking ${W}: deposit request message ${on ? 'listed' : 'not listed'}`, on ? depositTemplate > 0 : depositTemplate === 0, `rows=${depositTemplate}`)
    if (!on) check(`Settings → Booking ${W}: no deposit / Stripe wording, nothing says "disabled"`, !/訂金|Deposit|Stripe|停用|disabled/i.test(sectionText), '')
    await shot('01-settings-booking', W, `Settings → Booking, DEPOSITS_ENABLED=${run}`, on ? '[data-testid=booking-settings-payments]' : null)

    // /b for a chat link of the same restaurant.
    await goto(`/b/${TOKEN}`, 'form, [data-testid^=booking]')
    await sleep(1500)
    const partyFour = await evaluate(`(() => { const s = ${q('select')}; if (!s) return false; const o = [...s.options].find((x) => x.value === '4'); if (!o) return false; s.value = '4'; s.dispatchEvent(new Event('change', { bubbles: true })); return true })()`).catch(() => false)
    await sleep(800)
    const bDeposit = await count(B_DEPOSIT)
    const bText = await evaluate('document.body.innerText')
    check(`/b ${W}: deposit line/terms ${on ? 'shown' : 'absent'}`, on ? bDeposit > 0 : bDeposit === 0 && !/訂金|deposit|Stripe/i.test(bText), `deposit testids=${bDeposit} party4=${partyFour}`)
    await shot('02-booking-page', W, `/b, DEPOSITS_ENABLED=${run}`)
  }
} catch (err) {
  check('walk ran to the end', false, String(err?.stack ?? err).slice(0, 400))
  await shot('99-error', 0, 'where it stopped').catch(() => {})
} finally {
  check('0 console errors', consoleErrors.length === 0, JSON.stringify(consoleErrors.slice(0, 5)))
  fs.writeFileSync(path.join(OUT, `walk-steps-${run}.json`), JSON.stringify({ run, expect, steps, consoleErrors }, null, 2))
  ws.close(); chrome.kill()
}
