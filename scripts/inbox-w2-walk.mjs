/**
 * INBOX-001 W2: the browser walk of /dashboard/inbox on the local app started
 * by `scripts/inbox-w2-dev-app.sh` (fake WhatsApp provider, local Supabase,
 * data from `scripts/inbox-w2-dev-app.sh seed`).
 *
 *   PLAYWRIGHT_CORE=<path to a playwright-core package> CHROME=<chrome binary> \
 *   PGPORT=<local db port> WALK_LOCALE=zh-HK|en WALK_OUT=<evidence dir> node scripts/inbox-w2-walk.mjs
 *
 * Screenshots at 1440, 1024 and 390 of the list, a thread, the closed-window
 * template panel, the awaiting-staff banner, the resolved state and a failed
 * send, plus the layout audit (~/.claude/skills/ui-layout-audit) on each. The
 * client-ready checks (full pass only, WALK_ACTIONS=1): an empty, a long and a
 * Chinese name; an emoji message; the typed reply lands exactly as typed;
 * double click, two-tab retry and reload mid-send each make one message.
 * DB checks read counts and statuses only, never message bodies.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE)
const BASE = process.env.WALK_BASE ?? 'http://localhost:3140'
const OUT = process.env.WALK_OUT
const LOCALE = process.env.WALK_LOCALE ?? 'zh-HK'
const ACTIONS = process.env.WALK_ACTIONS === '1'
mkdirSync(OUT, { recursive: true })

const env = Object.fromEntries(readFileSync(join(homedir(), '.config/inbox-w2/staff.env'), 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)))
const ids = JSON.parse(readFileSync(join(homedir(), '.config/inbox-w2/conversations.json'), 'utf8'))
const AUDIT = readFileSync(join(homedir(), '.claude/skills/ui-layout-audit/layout-audit.js'), 'utf8')
const PG = ['-X', '-h', '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', 'postgres', '-d', 'postgres']
const psql = (sql) => execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim()

const results = { locale: LOCALE, checks: [], audits: [], console: [], failedRequests: [] }
function check(name, ok, detail = '') {
  results.checks.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
context.on('page', watch)
function watch(page) {
  page.on('console', (m) => { if (m.type() === 'error') results.console.push(m.text().slice(0, 300)) })
  page.on('response', (r) => { if (r.status() >= 500) results.failedRequests.push(`${r.status()} ${new URL(r.url()).pathname}`) })
}
const page = await context.newPage()

async function shot(name, width) {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
  await page.waitForTimeout(400)
  const audit = await page.evaluate(`(${'() => ' + AUDIT})()`)
  const blocking = audit.findings.filter((f) => f.sev === 'blocking').map((f) => `${f.check}: ${f.detail ?? ''} ${f.el ?? ''}`.slice(0, 300))
  const warnings = audit.findings.filter((f) => f.sev === 'warning').map((f) => `${f.check}: ${f.detail ?? ''} ${f.el ?? ''}`.slice(0, 300))
  results.audits.push({ name, width, summary: audit.summary, blocking, warnings })
  await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: false })
}

async function openConversation(id) {
  await page.goto(`${BASE}/dashboard/inbox?c=${id}`)
  await page.getByTestId('inbox-thread').waitFor({ timeout: 60_000 })
}

const staffTexts = (conv) => Number(psql(`SELECT count(*) FROM inbox_messages WHERE conversation_id = '${conv}' AND kind = 'out' AND NOT automated AND message_type = 'text'`))

// ---- login as staff of restaurant A
await page.goto(`${BASE}/login`)
await page.locator('#email').fill(env.INBOX_W2_STAFF_EMAIL)
await page.locator('#password').fill(env.INBOX_W2_PASSWORD)
await page.locator('button[type=submit]').click()
await page.waitForURL(/\/dashboard/, { timeout: 60_000 })

// ---- list + badge + isolation
await page.goto(`${BASE}/dashboard/inbox`)
await page.getByTestId('inbox-list').waitFor({ timeout: 60_000 })
const unreadA = psql(`SELECT sum(unread_count) FROM inbox_conversations WHERE restaurant_id = '${env.INBOX_W2_RESTAURANT_A}'`)
await page.getByTestId('nav-inbox-unread').waitFor({ timeout: 40_000 })
check('sidebar badge shows restaurant A unread total', (await page.getByTestId('nav-inbox-unread').innerText()).trim() === unreadA, `badge=${await page.getByTestId('nav-inbox-unread').innerText()} db=${unreadA}`)
check('restaurant B conversation never listed', (await page.getByText('B Diner (never visible to A)').count()) === 0 && (await page.getByTestId(`inbox-row-${ids.other}`).count()) === 0)
check('empty contact name shows the number', (await page.getByTestId(`inbox-row-${ids.closed}`).innerText()).includes('+999550000103'))
const longTitle = await page.getByTestId(`inbox-row-${ids.failed}`).locator('[title]').first().getAttribute('title')
check('long name kept in full in the title, truncated on screen', longTitle?.startsWith('Bartholomew-Alexander') ?? false)
check('Chinese name shown as typed', (await page.getByTestId(`inbox-row-${ids.handedOver}`).innerText()).includes('陳大文'))
check('foreign conversation id in the URL is not shown', await (async () => {
  await page.goto(`${BASE}/dashboard/inbox?c=${ids.other}`)
  await page.getByTestId('inbox-thread-not-found').waitFor({ timeout: 60_000 })
  return true
})())
await page.goto(`${BASE}/dashboard/inbox`)
await page.getByTestId('inbox-list').waitFor({ timeout: 60_000 })
for (const w of [1440, 1024, 390]) await shot('list', w)

// ---- views
await page.getByTestId('inbox-view-awaiting_staff').click()
await page.waitForURL(/view=awaiting_staff/)
await page.getByTestId(`inbox-row-${ids.handedOver}`).waitFor({ timeout: 30_000 })
check('Awaiting staff view lists the handed-over conversation', (await page.getByTestId(`inbox-row-${ids.closing}`).count()) === 0)
await page.getByTestId('inbox-view-resolved').click()
await page.getByTestId(`inbox-row-${ids.resolved}`).waitFor({ timeout: 30_000 })
check('Resolved view lists only the resolved conversation', (await page.getByTestId(`inbox-row-${ids.handedOver}`).count()) === 0)
await page.getByTestId('inbox-view-failed').click()
await page.getByTestId(`inbox-row-${ids.failed}`).waitFor({ timeout: 30_000 })
await page.getByTestId('inbox-view-window_closed').click()
await page.getByTestId(`inbox-row-${ids.closed}`).waitFor({ timeout: 30_000 })
check('Window closed and Failed views list their conversations', true)

// ---- thread: awaiting staff (handed over) + emoji message + read
await page.setViewportSize({ width: 1440, height: 900 })
await openConversation(ids.handedOver)
await page.getByTestId('inbox-banner-awaiting').waitFor()
check('emoji-heavy message renders exactly', (await page.getByTestId('inbox-thread-messages').getByText('🍜🍣🥟 有冇窗口位？🎉🎉 謝謝 🙏', { exact: true }).count()) === 1)
check('purged message shows the placeholder', (await page.locator('[data-testid$="-purged"]').count()) === 1)
await page.waitForFunction(() => true)
await page.waitForTimeout(1500)
check('opening the thread marks it read (unread 0 in DB)', psql(`SELECT unread_count FROM inbox_conversations WHERE id = '${ids.handedOver}'`) === '0')
for (const w of [1440, 1024, 390]) await shot('thread-awaiting-staff', w)
await page.setViewportSize({ width: 1440, height: 900 })

// ---- closing banner
await openConversation(ids.closing)
await page.getByTestId('inbox-banner-closing').waitFor()
for (const w of [1440, 390]) await shot('thread-window-closing', w)

// ---- closed window → template panel
await page.setViewportSize({ width: 1440, height: 900 })
await openConversation(ids.closed)
await page.getByTestId('inbox-template-panel').waitFor()
check('closed window shows the template panel, no text composer', (await page.getByTestId('inbox-composer').count()) === 0)
await page.getByTestId('inbox-template-panel').getByRole('button', { name: /weekend_promo/ }).waitFor({ timeout: 30_000 })
check('pending template listed but not sendable', await page.getByTestId('inbox-template-panel').getByRole('button', { name: /weekend_promo/ }).isDisabled() && await page.locator('[data-testid$="-not-sendable"]').count() >= 2)
await page.getByTestId('inbox-template-panel').getByRole('button', { name: /order_ready/ }).click()
await page.getByTestId('inbox-template-var-name').fill('陳生')
await page.getByTestId('inbox-template-var-code').fill('A12')
for (const w of [1440, 1024, 390]) await shot('thread-window-closed-template', w)
await page.setViewportSize({ width: 1440, height: 900 })

// ---- failed send (seeded) with Retry
await openConversation(ids.failed)
await page.locator('[data-testid$="-retry"]').first().waitFor()
for (const w of [1440, 1024, 390]) await shot('thread-send-failed', w)
await page.setViewportSize({ width: 1440, height: 900 })

// ---- resolved
await openConversation(ids.resolved)
await page.getByTestId('inbox-banner-resolved').waitFor()
check('resolved is read-only (no composer, no template panel)', (await page.getByTestId('inbox-composer').count()) === 0 && (await page.getByTestId('inbox-template-panel').count()) === 0)
for (const w of [1440, 1024, 390]) await shot('thread-resolved', w)
await page.setViewportSize({ width: 1440, height: 900 })

if (ACTIONS) {
  // 1. typed reply exactly as typed, with a double click → one message
  await openConversation(ids.handedOver)
  const typed = '你好陳生 🙏  今晚 7:00，4 位已留座。\nSee you · 多謝！ 😀'
  const before = staffTexts(ids.handedOver)
  await page.getByTestId('inbox-composer-input').fill(typed)
  await page.getByTestId('inbox-composer-send').dblclick()
  await page.waitForFunction((t) => [...document.querySelectorAll('[data-author="staff"] p')].some((p) => p.textContent === t), typed, { timeout: 30_000 })
  await page.waitForTimeout(1500)
  check('double click on Send makes one message', staffTexts(ids.handedOver) === before + 1, `before=${before} after=${staffTexts(ids.handedOver)}`)
  const shown = await page.$$eval('[data-author="staff"] p', (ps, t) => ps.filter((p) => p.textContent === t).length, typed)
  check('the typed reply appears exactly as typed', shown === 1)
  check('composer cleared after a successful send', (await page.getByTestId('inbox-composer-input').inputValue()) === '')
  check('preview stored as [staff message], never the text', psql(`SELECT count(*) FROM whatsapp_messages WHERE restaurant_id = '${env.INBOX_W2_RESTAURANT_A}' AND phone_e164 = '+999550000101' AND content_preview = '[staff message]'`) !== '0')

  // 2. a failed send keeps the draft and shows the provider error
  const failing = 'Please confirm your booking #fail 🙏'
  await page.getByTestId('inbox-composer-input').fill(failing)
  await page.getByTestId('inbox-composer-send').click()
  await page.getByTestId('inbox-composer-error').waitFor({ timeout: 30_000 })
  check('failed send keeps the draft exactly', (await page.getByTestId('inbox-composer-input').inputValue()) === failing)
  check('failed send shows the provider error inline', (await page.getByTestId('inbox-composer-error').innerText()).includes('131026'))
  for (const w of [1440, 1024, 390]) await shot('composer-send-failed', w)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByTestId('inbox-composer-input').fill('')

  // 3. reload mid-send → one message
  const reloadText = `Reload mid-send ${Date.now()}`
  const beforeReload = staffTexts(ids.handedOver)
  await page.getByTestId('inbox-composer-input').fill(reloadText)
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/messages'))
  await page.getByTestId('inbox-composer-send').click()
  await sent
  await page.reload()
  await page.getByTestId('inbox-thread').waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2500)
  const afterReload = staffTexts(ids.handedOver)
  check('reload mid-send makes one message', afterReload === beforeReload + 1, `before=${beforeReload} after=${afterReload}`)
  await page.waitForFunction((t) => [...document.querySelectorAll('[data-author="staff"] p')].filter((p) => p.textContent === t).length === 1, reloadText, { timeout: 30_000 })
  check('after reload the message shows once', true)

  // 4. retry in two tabs → one resend
  const failedMsg = psql(`SELECT id FROM inbox_messages WHERE conversation_id = '${ids.failed}' AND status = 'failed' LIMIT 1`)
  const tab2 = await context.newPage()
  await openConversation(ids.failed)
  await tab2.goto(`${BASE}/dashboard/inbox?c=${ids.failed}`)
  await tab2.getByTestId(`inbox-message-${failedMsg}-retry`).waitFor({ timeout: 60_000 })
  await Promise.all([page.getByTestId(`inbox-message-${failedMsg}-retry`).click(), tab2.getByTestId(`inbox-message-${failedMsg}-retry`).click()])
  await page.waitForTimeout(2500)
  const retryRow = psql(`SELECT status || '|' || (provider_message_id LIKE 'wamid.devfake-%') FROM inbox_messages WHERE id = '${failedMsg}'`)
  const retryAudits = psql(`SELECT count(*) FROM admin_audit_logs WHERE action = 'inbox.retry' AND details->>'message_id' = '${failedMsg}'`)
  check('retry in two tabs makes one resend (one inbox.retry audit, message sent)', retryRow === 'sent|true' && retryAudits === '1', `row=${retryRow} audits=${retryAudits}`)
  await tab2.close()

  // 5. template send on the closed window
  await openConversation(ids.closed)
  await page.getByTestId('inbox-template-panel').getByRole('button', { name: /order_ready/ }).click()
  await page.getByTestId('inbox-template-var-name').fill('陳生')
  await page.getByTestId('inbox-template-var-code').fill('A12')
  await page.getByTestId('inbox-template-send').click()
  await page.getByTestId('inbox-template-sent').waitFor({ timeout: 30_000 })
  check('approved template sends on a closed window; preview is the template name', psql(`SELECT count(*) FROM whatsapp_messages WHERE restaurant_id = '${env.INBOX_W2_RESTAURANT_A}' AND phone_e164 = '+999550000103' AND content_preview = 'order_ready'`) === '1')

  // 6. resolve → read-only, reopen → composer back
  await openConversation(ids.handedOver)
  await page.getByTestId('inbox-resolve').click()
  await page.getByTestId('inbox-banner-resolved').waitFor({ timeout: 30_000 })
  check('resolve ends handover', psql(`SELECT (handoff_at IS NULL) || '|' || (resolved_at IS NOT NULL) FROM inbox_conversations WHERE id = '${ids.handedOver}'`) === 'true|true')
  await page.getByTestId('inbox-reopen').click()
  await page.getByTestId('inbox-composer').waitFor({ timeout: 30_000 })
  check('reopen brings the composer back', true)
  const audits = psql(`SELECT string_agg(action || '=' || n, ',' ORDER BY action) FROM (SELECT action, count(*) n FROM admin_audit_logs WHERE details->>'restaurant_id' = '${env.INBOX_W2_RESTAURANT_A}' GROUP BY action) a`)
  check('audit rows per action', true, audits)
}

results.blockingTotal = results.audits.reduce((n, a) => n + a.blocking.length, 0)
writeFileSync(join(OUT, 'walk.json'), JSON.stringify(results, null, 2))
console.log(`checks ${results.checks.filter((c) => c.ok).length}/${results.checks.length}; blocking layout findings ${results.blockingTotal}; console errors ${results.console.length}; 5xx ${results.failedRequests.length}`)
await browser.close()
process.exit(results.checks.every((c) => c.ok) ? 0 : 1)
