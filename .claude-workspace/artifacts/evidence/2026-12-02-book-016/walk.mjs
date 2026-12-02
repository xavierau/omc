import { spawn, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
// BOOK-016 local walk driver (fake data only; CDP helpers from BOOK-019's walk.mjs). Headless Chromium over CDP;
// screenshots + the ui-layout-audit script per screen; writes walk-steps-<tag>.json.
//   node walk.mjs <locale> <width> <password-file>   (dev server on 3161 via dev-run.sh <locale>)
// Stripe's approve page is simulated in the browser: the request to connect.stripe.com/oauth/authorize is paused
// (CDP Fetch) and answered with the 302 Stripe sends after approve / cancel, to the redirect_uri it was given.
// The server's calls to Stripe (oauth/token, accounts, oauth/deauthorize) go to fake-stripe.cjs.

const [locale, widthArg, passwordFile] = process.argv.slice(2)
const password = fs.readFileSync(passwordFile, 'utf8').trim()
const W = Number(widthArg)
const phone = W < 600
const H = phone ? 844 : 900
const OUT = path.dirname(new URL(import.meta.url).pathname)
const BASE = 'http://localhost:3161'
const RID = '16161616-1616-4616-8616-161616161616'
const CHROME = `${os.homedir()}/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const AUDIT = fs.readFileSync(`${os.homedir()}/.claude/skills/ui-layout-audit/layout-audit.js`, 'utf8')
const PORT = 9600 + (W % 97) + (locale === 'en' ? 1 : 0)
const tag = `${locale === 'en' ? 'en' : 'zh'}-${W}`
const steps = []
const STRIPE_LOG = path.join(OUT, 'stripe-fake.jsonl')
/** Per-run suffix for the fake one-time codes (the fake, like Stripe, refuses a code used before). */
const RUN = randomBytes(4).toString('hex')
const code = (name) => `ac_walk_${name}_${RUN}`

const sql = (q) => execFileSync('psql', ['-X', '-h', '127.0.0.1', '-p', '55822', '-U', 'postgres', '-d', 'postgres', '-Atc', q], { env: { ...process.env, PGPASSWORD: 'postgres' } }).toString().trim()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const resetAccount = () => sql(`DELETE FROM merchant_payment_accounts WHERE restaurant_id = '${RID}'`)
const stripeCalls = () => (fs.existsSync(STRIPE_LOG) ? fs.readFileSync(STRIPE_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b16-'))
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
/** What the simulated Stripe page does with the next authorize request. */
let stripeAction = null
let lastAuthorize = null
let failLinkStart = false
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data)
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params.exceptionDetails.exception?.description?.slice(0, 300) ?? m.params.exceptionDetails.text)
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300))
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') consoleErrors.push(`log: ${m.params.entry.text.slice(0, 200)} ${m.params.entry.url ?? ''}`)
  if (m.method === 'Fetch.requestPaused') {
    const { requestId, request } = m.params
    const u = new URL(request.url)
    if (u.host === 'connect.stripe.com') {
      lastAuthorize = Object.fromEntries(u.searchParams)
      const back = new URL(lastAuthorize.redirect_uri)
      const a = stripeAction ?? { error: 'access_denied' }
      if (a.error) { back.searchParams.set('error', a.error); back.searchParams.set('error_description', 'The user denied your request') }
      else back.searchParams.set('code', a.code)
      back.searchParams.set('state', a.state ?? lastAuthorize.state)
      if (!a.error) back.searchParams.set('scope', 'read_write')
      void send('Fetch.fulfillRequest', { requestId, responseCode: 302, responseHeaders: [{ name: 'Location', value: back.toString() }], body: '' })
    } else if (failLinkStart && u.pathname === '/api/dashboard/settings/payments/link') {
      void send('Fetch.fulfillRequest', { requestId, responseCode: 502, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: Buffer.from('{"error":"provider_unavailable"}').toString('base64') })
    } else {
      void send('Fetch.continueRequest', { requestId })
    }
  }
})
const evaluate = async (expression) => {
  const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (res.result?.exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${res.result.exceptionDetails.exception?.description ?? res.result.exceptionDetails.text}`)
  return res.result?.result?.value
}
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable')
await send('Fetch.enable', { patterns: [{ urlPattern: 'https://connect.stripe.com/*' }, { urlPattern: '*/api/dashboard/settings/payments/link' }] })
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: phone ? 2 : 1, mobile: false })

const q = (sel) => `([...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getClientRects().length > 0) ?? null)`
const exists = (sel) => evaluate(`!!${q(sel)}`)
async function waitFor(sel, ms = 20000) {
  for (let t = 0; t < ms; t += 200) { if (await exists(sel)) return; await sleep(200) }
  throw new Error(`timeout waiting for ${sel}`)
}
async function goto(url, sel) {
  await send('Page.navigate', { url: url.startsWith('http') ? url : BASE + url }); await sleep(800)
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
  if (text) await send('Input.insertText', { text })
  await sleep(400)
}
const text = (sel) => evaluate(`(${q(sel)}?.innerText ?? '').trim()`)
const attr = (sel, a) => evaluate(`${q(sel)}?.getAttribute(${JSON.stringify(a)}) ?? null`)
const url = () => evaluate('location.pathname + location.search')
async function shot(name, note) {
  await evaluate(`${q('[data-testid=booking-settings-payments]')}?.scrollIntoView({ block: 'start' })`).catch(() => {})
  await sleep(600)
  const audit = await evaluate(AUDIT).catch((e) => ({ error: String(e) }))
  const file = `${name}-${tag}.jpeg`
  const img = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 })
  fs.writeFileSync(path.join(OUT, file), Buffer.from(img.result.data, 'base64'))
  const blocking = (audit?.findings ?? []).filter((f) => f.sev === 'blocking')
  const warnings = (audit?.findings ?? []).filter((f) => f.sev === 'warning').map((f) => `${f.check}: ${String(f.el).slice(0, 90)} | ${String(f.detail).slice(0, 120)}`)
  steps.push({ step: name, note, file, url: await url(), audit: audit?.summary ?? audit, blocking, warnings })
  console.log(`${file}  blocking=${audit?.summary?.blocking ?? '?'} warning=${audit?.summary?.warning ?? '?'}`)
}
const check = (name, ok, detail) => { steps.push({ check: name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail ?? ''}`) }

const SETTINGS = '/dashboard/setup/bookings'
const PAY = '[data-testid=booking-settings-payments]'
const LINK = '[data-testid=booking-settings-payment-link]'
const ERR = '[data-testid=booking-settings-payment-link-error]'
/** Press Link; the simulated Stripe page answers with `action`; wait for Settings to load again. */
async function linkWith(action) {
  stripeAction = action
  lastAuthorize = null
  await goto(SETTINGS, LINK)
  await click(LINK)
  for (let t = 0; t < 30000; t += 250) {
    const u = await url().catch(() => '')
    if (u.startsWith(SETTINGS) && lastAuthorize) break
    await sleep(250)
  }
  await waitFor(PAY, 60000)
  await waitFor('[data-testid=booking-settings-payment-status]')
  for (let t = 0; t < 15000 && /Checking|正在檢查/.test(await text('[data-testid=booking-settings-payment-status]')); t += 250) await sleep(250)
  await sleep(700)
}

try {
  sql(`DELETE FROM payment_link_states WHERE restaurant_id = '${RID}'`)
  resetAccount()
  fs.rmSync(STRIPE_LOG, { force: true })
  await goto('/login', 'input[type=email]')
  await type('input[type=email]', 'walk-book016@example.test')
  await type('input[type=password]', password)
  await click('button[type=submit]')
  await sleep(4000)

  // 01. AC-1: no account → Create and Link.
  await goto(SETTINGS, LINK)
  check('AC-1 no account: Create + Link both shown', (await exists('[data-testid=booking-settings-payment-connect]')) && (await exists(LINK)),
    JSON.stringify({ create: await text('[data-testid=booking-settings-payment-connect]'), link: await text(LINK), status: await text('[data-testid=booking-settings-payment-status]') }))
  await shot('01-payments-create-and-link', 'No account: Create a Stripe account + Link my existing Stripe account')

  // 02. Link pressed, provider unavailable (POST /link answered 502 in the browser; the route's 502 path is unit-tested).
  failLinkStart = true
  await goto(SETTINGS, LINK)
  await click(LINK)
  await waitFor(ERR)
  failLinkStart = false
  check('Link → 502: inline "Stripe is unavailable", nothing changes', (await attr(ERR, 'data-kind')) === 'unavailable' && (await url()).startsWith(SETTINGS),
    JSON.stringify({ kind: await attr(ERR, 'data-kind'), text: await text(ERR) }))
  await shot('02-link-unavailable', 'Link pressed, provider unavailable (simulated 502 from POST /link)')

  // 03. AC-3 cancelled on Stripe.
  await linkWith({ error: 'access_denied' })
  const auth = lastAuthorize ?? {}
  check('authorize URL: response_type=code, client id, scope read_write, 43-char state, redirect_uri = our return route',
    auth.response_type === 'code' && /^ca_walkfake/.test(auth.client_id ?? '') && auth.scope === 'read_write' && /^[A-Za-z0-9_-]{43}$/.test(auth.state ?? '') &&
      auth.redirect_uri === `${BASE}/api/dashboard/settings/payments/link/return` && !Object.keys(auth).some((k) => k.startsWith('stripe_user')),
    JSON.stringify({ ...auth, state: auth.state ? `<${auth.state.length} chars>` : null }))
  check('AC-3 cancelled → "Not linked, try again", both actions still offered, nothing stored',
    (await attr(ERR, 'data-kind')) === 'failed' && (await exists(LINK)) && sql(`SELECT count(*) FROM merchant_payment_accounts WHERE restaurant_id='${RID}'`) === '0',
    JSON.stringify({ text: await text(ERR), url: await url() }))
  await shot('03-link-cancelled', 'Cancelled on Stripe: Not linked, try again')

  // 04. R71 state mismatch: the return carries a state we never issued.
  const tokenCallsBefore = stripeCalls().filter((c) => c.path === '/oauth/token').length
  await linkWith({ code: code('active'), state: randomBytes(32).toString('base64url') })
  check('R71 unknown state → "This link has expired, start again", no token exchange, nothing stored',
    (await attr(ERR, 'data-kind')) === 'expired' && stripeCalls().filter((c) => c.path === '/oauth/token').length === tokenCallsBefore &&
      sql(`SELECT count(*) FROM merchant_payment_accounts WHERE restaurant_id='${RID}'`) === '0',
    JSON.stringify({ text: await text(ERR) }))
  await shot('04-link-expired', 'Return with a state we did not issue: This link has expired, start again')

  // 05. R75 currency.
  await linkWith({ code: code('usd') })
  check('R75 USD account → "doesn\'t use HKD", nothing stored, link revoked (oauth/deauthorize)',
    (await attr(ERR, 'data-kind')) === 'currency' && sql(`SELECT count(*) FROM merchant_payment_accounts WHERE restaurant_id='${RID}'`) === '0' &&
      stripeCalls().some((c) => c.path === '/oauth/deauthorize'),
    JSON.stringify({ text: await text(ERR) }))
  await shot('05-link-currency', 'A USD Stripe account: refused, nothing stored')

  // 06. R75 / A4: already on another restaurant.
  const deauthBefore = stripeCalls().filter((c) => c.path === '/oauth/deauthorize').length
  await linkWith({ code: code('taken') })
  check('R75 account held by another restaurant → "already connected to another restaurant", nothing stored, NOT revoked',
    (await attr(ERR, 'data-kind')) === 'taken' && sql(`SELECT count(*) FROM merchant_payment_accounts WHERE restaurant_id='${RID}'`) === '0' &&
      stripeCalls().filter((c) => c.path === '/oauth/deauthorize').length === deauthBefore &&
      sql(`SELECT status FROM merchant_payment_accounts WHERE provider_account_id='acct_1WalkTaken'`) === 'active',
    JSON.stringify({ text: await text(ERR) }))
  await shot('06-link-taken', 'An account another restaurant already holds: refused')

  // 07. AC-2 restricted.
  await linkWith({ code: code('restricted') })
  check('AC-2 restricted account linked → chip Action needed + Stripe reason + "Stripe account linked"; Continue + Link still offered',
    (await exists('[data-testid=booking-settings-payment-linked]')) && (await exists('[data-testid=booking-settings-payment-reason]')) && (await exists(LINK)) &&
      sql(`SELECT status || '|' || provider_account_id || '|' || restriction_reason FROM merchant_payment_accounts WHERE restaurant_id='${RID}'`) === 'restricted|acct_1WalkRestricted|requirements.past_due',
    JSON.stringify({ status: await text('[data-testid=booking-settings-payment-status]'), reason: await text('[data-testid=booking-settings-payment-reason]') }))
  await shot('07-linked-restricted', 'Linked a restricted account: Action needed with the reason')

  // 08. AC-2 active (replaces the restricted row of this restaurant: AC-1 offers Link while not active).
  await linkWith({ code: code('active') })
  const returnUrl = (() => { const b = new URL(lastAuthorize.redirect_uri); b.searchParams.set('code', code('active')); b.searchParams.set('state', lastAuthorize.state); return b.toString() })()
  check('AC-2 active account linked → chip Active, "Stripe account linked", Link and Create hidden; row active acct_1WalkActive',
    (await exists('[data-testid=booking-settings-payment-linked]')) && !(await exists(LINK)) && !(await exists('[data-testid=booking-settings-payment-connect]')) &&
      sql(`SELECT status || '|' || provider_account_id || '|' || currency FROM merchant_payment_accounts WHERE restaurant_id='${RID}'`) === 'active|acct_1WalkActive|HKD',
    JSON.stringify({ status: await text('[data-testid=booking-settings-payment-status]'), notice: await text('[data-testid=booking-settings-payment-linked]') }))
  check('R73 audit rows: one per link, actor = the admin, provider account ids',
    sql(`SELECT string_agg(details->>'provider_account_id', ',' ORDER BY created_at) FROM admin_audit_logs WHERE action='payment_account.linked' AND details->>'restaurant_id'='${RID}'`) === 'acct_1WalkRestricted,acct_1WalkActive',
    sql(`SELECT count(*) || ' rows, users ' || string_agg(DISTINCT user_id::text, ',') FROM admin_audit_logs WHERE action='payment_account.linked' AND details->>'restaurant_id'='${RID}'`))
  // Six starts reached the server (02 was answered in the browser); 04's return carried a forged state, so its real one stays unused.
  const st = sql(`SELECT count(*) || '|' || count(*) FILTER (WHERE used_at IS NULL) || '|' || bool_and(state_hash ~ '^[0-9a-f]{64}$') FROM payment_link_states WHERE restaurant_id='${RID}'`)
  check('R71/R74: states stored by hash only; every state whose return came back is used (6 started, 1 unused = the forged-return one)', st === '6|1|true', st)
  await shot('08-linked-active', 'Linked an active HKD account: Active + Stripe account linked; actions hidden')

  // 09. R71 replay of the same return URL.
  const tokens = stripeCalls().filter((c) => c.path === '/oauth/token' && c.code === code('active')).length
  await goto(returnUrl, PAY)
  await sleep(1500)
  check('R71 replaying the same return (state + code) → "link has expired", code not traded again, account unchanged',
    (await attr(ERR, 'data-kind')) === 'expired' && stripeCalls().filter((c) => c.path === '/oauth/token' && c.code === code('active')).length === tokens &&
      sql(`SELECT status || '|' || provider_account_id FROM merchant_payment_accounts WHERE restaurant_id='${RID}'`) === 'active|acct_1WalkActive',
    JSON.stringify({ text: await text(ERR), tokenCalls: tokens }))
  await shot('09-replay-expired', 'The same return URL again: refused, nothing traded')

  // `next dev` prints each request line with its query string (` GET /api/...?code=...`); that is the dev server's own
  // request log, not the app's. The app's own lines ([Payments] ...) must carry no code, state or token.
  const appLines = fs.readFileSync(path.join(OUT, process.env.DEV_LOG ?? `dev-server-${locale === "en" ? "en" : "zh"}.log`), 'utf8').split('\n').filter((l) => !/^\s*(GET|POST|PUT|PATCH|DELETE) \//.test(l))
  const paymentLines = appLines.filter((l) => l.includes('[Payments]'))
  check('R74 app log ([Payments] lines) has no OAuth code, state or token',
    paymentLines.length > 0 && !appLines.some((l) => /ac_walk_|rt_walk|sk_test_walkFAKE/.test(l) || (lastAuthorize?.state && l.includes(lastAuthorize.state))),
    `${paymentLines.length} [Payments] lines`)
} catch (err) {
  check('walk ran to the end', false, String(err?.stack ?? err).slice(0, 400))
  await shot('99-error', 'where it stopped').catch(() => {})
} finally {
  const expected = consoleErrors.filter((e) => /status of 502 .*\/api\/dashboard\/settings\/payments\/link$/.test(e))
  const real = consoleErrors.filter((e) => !expected.includes(e))
  check('0 console errors (the simulated 502 of step 02 excepted)', real.length === 0, JSON.stringify({ real: real.slice(0, 5), expected502: expected.length }))
  fs.writeFileSync(path.join(OUT, `walk-steps-${tag}.json`), JSON.stringify({ tag, steps, consoleErrors }, null, 2))
  ws.close(); chrome.kill()
}
