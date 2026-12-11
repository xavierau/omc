/**
 * INBOX-002 W2: the two-staff assignment walk of /dashboard/inbox on the local
 * app started by `scripts/inbox-002-w2-dev-app.sh` (this tree's own local
 * Supabase, fake WhatsApp provider, data from `... seed`).
 *
 *   PLAYWRIGHT_CORE=<playwright-core dir> CHROME=<chrome binary> WALK_OUT=<evidence dir> \
 *   REALTIME_CONTAINER=supabase_realtime_whatsapp-crm-wt16 node scripts/inbox-002-w2-walk.mjs
 *
 * Staff A (long accented name) and staff B, each in their own browser context.
 * Part 1, Realtime up: reach the inbox from the sidebar; Mine/Unassigned; A
 * claims by sending; B sees the lock live, keeps a draft, takes over; A's
 * composer locks; reassign and unassign. Part 2, Realtime container stopped:
 * the reconnecting banner, a stale send refused with 409 (draft kept, composer
 * locks), and the 10 s poll catching up. Part 3: Realtime back, banner gone.
 * Screenshots at 1440 and 390 with the layout audit on each. DB checks read
 * ids and counts only, never message bodies.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE)
const BASE = process.env.WALK_BASE ?? 'http://localhost:3160'
const OUT = process.env.WALK_OUT
const REALTIME = process.env.REALTIME_CONTAINER ?? 'supabase_realtime_whatsapp-crm-wt16'
mkdirSync(OUT, { recursive: true })

const env = Object.fromEntries(readFileSync(join(homedir(), '.config/inbox-002-w2/staff.env'), 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)))
const ids = JSON.parse(readFileSync(join(homedir(), '.config/inbox-002-w2/conversations.json'), 'utf8'))
const AUDIT = readFileSync(join(homedir(), '.claude/skills/ui-layout-audit/layout-audit.js'), 'utf8')
const PG = ['-X', '-h', '127.0.0.1', '-p', process.env.PGPORT ?? '56162', '-U', 'postgres', '-d', 'postgres']
const psql = (sql) => execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim()
const NAME_A = env.W2_STAFF_A_EMAIL.split('@')[0]
const NAME_B = env.W2_STAFF_B_EMAIL.split('@')[0]

const results = { started: new Date().toISOString(), checks: [], audits: [], timings: {}, console: [], failedRequests: [] }
function check(name, ok, detail = '') {
  results.checks.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}
const assignee = (conv) => psql(`SELECT coalesce(assigned_user_id::text, 'null') FROM inbox_conversations WHERE id = '${conv}'`)
const audits = (conv, action) => Number(psql(`SELECT count(*) FROM admin_audit_logs WHERE action = '${action}' AND details->>'conversation_id' = '${conv}'`))
const staffTexts = (conv) => Number(psql(`SELECT count(*) FROM inbox_messages WHERE conversation_id = '${conv}' AND kind = 'out' AND NOT automated`))

const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true })
async function staff(label, email) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  page.on('console', (m) => { if (m.type() === 'error') results.console.push(`${label}: ${m.text().replace(/apikey=[^&\s']+/g, 'apikey=<redacted>').slice(0, 300)}`) })
  page.on('response', (r) => { if (r.status() >= 500) results.failedRequests.push(`${label} ${r.status()} ${new URL(r.url()).pathname}`) })
  await page.goto(`${BASE}/login`)
  // Staff A's address is non-ASCII; the browser's type=email check would block it (GoTrue accepts it once stored).
  await page.locator('form').evaluate((f) => f.setAttribute('novalidate', ''))
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(env.W2_PASSWORD)
  await page.locator('button[type=submit]').click()
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 })
  return { label, context, page }
}

async function shot(page, name, width) {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
  await page.waitForTimeout(500)
  // The Next.js dev-tools badge (dev server only, absent from a production build) sits over the sidebar's sign-out button.
  results.devOverlayHidden = (await page.evaluate(() => { const n = document.querySelectorAll('nextjs-portal'); n.forEach((e) => e.remove()); return n.length })) > 0 || results.devOverlayHidden === true
  const audit = await page.evaluate(`(${'() => ' + AUDIT})()`)
  const pick = (sev) => audit.findings.filter((f) => f.sev === sev).map((f) => `${f.check}: ${f.detail ?? ''} ${f.el ?? ''}`.slice(0, 300))
  results.audits.push({ name, width, summary: audit.summary, blocking: pick('blocking'), warnings: pick('warning') })
  await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: false })
  await page.setViewportSize({ width: 1440, height: 900 })
}
async function shots(page, name) {
  for (const w of [1440, 390]) await shot(page, name, w)
}

async function waitFor(fn, ms) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (await fn()) return Date.now() - start
    await new Promise((r) => setTimeout(r, 100))
  }
  return null
}
const chip = (page, testId) => page.getByTestId(testId).getAttribute('data-assignee').catch(() => null)
const composerMode = (page) => page.getByTestId('inbox-thread').getAttribute('data-composer').catch(() => null)
async function openFromList(page, view, conv) {
  await page.getByTestId(`inbox-view-${view}`).click()
  await page.getByTestId(`inbox-row-${conv}`).click()
  await page.waitForFunction((id) => document.querySelector('[data-testid="inbox-thread"]')?.getAttribute('data-conversation') === id, conv, { timeout: 60_000 })
}

// ================= Part 1: Realtime up =================
execFileSync('docker', ['start', REALTIME])
const a = await staff('A', env.W2_STAFF_A_EMAIL)
const b = await staff('B', env.W2_STAFF_B_EMAIL)

// Reachable: the sidebar entry 收件箱 → the inbox, for both.
for (const s of [a, b]) {
  await s.page.goto(`${BASE}/dashboard`)
  await s.page.getByRole('link', { name: /收件箱/ }).first().click()
  await s.page.waitForURL(/\/dashboard\/inbox/, { timeout: 60_000 })
  await s.page.getByTestId('inbox-list').waitFor({ timeout: 60_000 })
}
check('both staff reach the inbox from the sidebar 收件箱 entry', true)
const liveA = await waitFor(async () => (await a.page.getByTestId('inbox-live-status').count()) === 0, 4000)
await a.page.waitForTimeout(2500)
check('Realtime up: no reconnecting banner after the 2 s grace', (await a.page.getByTestId('inbox-live-status').count()) === 0 && liveA !== null)

// Views for A.
await a.page.getByTestId('inbox-view-unassigned').click()
await a.page.waitForURL(/view=unassigned/)
await a.page.getByTestId(`inbox-row-${ids.claim}`).waitFor({ timeout: 30_000 })
await a.page.waitForTimeout(800)
const unassignedRows = await a.page.locator('[data-testid^="inbox-row-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')).filter((t) => /^inbox-row-[0-9a-f-]{36}$/.test(t)))
check('Unassigned lists exactly the two open unassigned conversations (not the held, resolved or restaurant-B ones)',
  JSON.stringify(unassignedRows.sort()) === JSON.stringify([`inbox-row-${ids.claim}`, `inbox-row-${ids.open}`].sort()), unassignedRows.join(','))
check('Unassigned rows carry the "Unassigned" chip', (await chip(a.page, `inbox-assignee-chip-${ids.claim}`)) === 'unassigned')
await shots(a.page, '01-a-list-unassigned')
await a.page.getByTestId('inbox-view-mine').click()
await a.page.waitForURL(/view=mine/)
await a.page.getByTestId('inbox-list-empty').waitFor({ timeout: 30_000 })
check("A's Mine view is empty with its own empty state", (await a.page.getByTestId('inbox-list-empty').getAttribute('data-view')) === 'mine')
await shots(a.page, '02-a-list-mine-empty')
await b.page.getByTestId('inbox-view-mine').click()
await b.page.getByTestId(`inbox-row-${ids.heldByB}`).waitFor({ timeout: 30_000 })
check("B's Mine view lists the conversation B holds, chip 'Assigned to you'", (await chip(b.page, `inbox-assignee-chip-${ids.heldByB}`)) === 'you')

// A opens the unassigned conversation: composer open, header Assign to me.
await openFromList(a.page, 'unassigned', ids.claim)
check('A: unassigned conversation → composer open, chip Unassigned, Assign to me offered',
  (await composerMode(a.page)) === 'text' && (await chip(a.page, 'inbox-thread-assignee')) === 'unassigned' && (await a.page.getByTestId('inbox-assign-me').count()) === 1)
await shots(a.page, '03-a-thread-unassigned')

// B opens the same conversation and starts typing a draft.
await openFromList(b.page, 'open', ids.claim)
const draftB = '我幫你睇吓今晚 7 點… (B 未發送)'
await b.page.getByTestId('inbox-composer-input').fill(draftB)

// A claims it by sending.
const replyA = '你好陳生，今晚 7 點 4 位冇問題 👍'
await a.page.getByTestId('inbox-composer-input').fill(replyA)
await a.page.getByTestId('inbox-composer-send').click()
await a.page.getByText(replyA).first().waitFor({ timeout: 30_000 })
const sentAt = Date.now()
await waitFor(async () => (await chip(a.page, 'inbox-thread-assignee')) === 'you', 10_000)
check('A: the send claims it → bubble shown, header "Assigned to you", DB assignee = A, one inbox.claim audit row',
  (await a.page.getByText(replyA).count()) >= 1 && (await chip(a.page, 'inbox-thread-assignee')) === 'you' && assignee(ids.claim) === env.W2_STAFF_A_ID && audits(ids.claim, 'inbox.claim') === 1,
  `assignee=${assignee(ids.claim)} claims=${audits(ids.claim, 'inbox.claim')}`)
await shots(a.page, '04-a-thread-mine-after-send')

// B, without reloading: the composer locks live, naming A; B's draft is kept.
const lockMs = await waitFor(async () => (await composerMode(b.page)) === 'locked', 10_000)
results.timings.lockOnBAfterASendMs = lockMs === null ? null : Date.now() - sentAt
check('B (no reload): composer locks within 3 s of A\'s send (Realtime)', lockMs !== null && results.timings.lockOnBAfterASendMs <= 3000, `${results.timings.lockOnBAfterASendMs} ms`)
const lockedText = await b.page.getByTestId('inbox-composer-locked').innerText()
check('B: the locked composer names A (long accented name) and offers Assign to me', lockedText.includes(NAME_A) && (await b.page.getByTestId('inbox-assign-me').count()) === 1, lockedText.replace(/\s+/g, ' ').slice(0, 160))
check('B: the list row chip names A', (await b.page.getByTestId(`inbox-assignee-chip-${ids.claim}`).innerText()).includes(NAME_A))
check('B: A\'s new bubble shows without a reload', (await b.page.getByText(replyA).count()) >= 1)
await shots(b.page, '05-b-thread-locked-live')

// B takes over: Assign to me; B's draft comes back.
await b.page.getByTestId('inbox-assign-me').click()
await waitFor(async () => (await composerMode(b.page)) === 'text', 10_000)
check('B: Assign to me → unlocked, chip "Assigned to you", the draft typed before the lock is still there',
  (await chip(b.page, 'inbox-thread-assignee')) === 'you' && (await b.page.getByTestId('inbox-composer-input').inputValue()) === draftB)
check('DB: assignee = B, one inbox.reassign audit row (take-over from A)', assignee(ids.claim) === env.W2_STAFF_B_ID && audits(ids.claim, 'inbox.reassign') === 1, `reassign=${audits(ids.claim, 'inbox.reassign')}`)
const takenAt = Date.now()
const lockA = await waitFor(async () => (await composerMode(a.page)) === 'locked', 10_000)
results.timings.lockOnAAfterBTakeOverMs = lockA === null ? null : Date.now() - takenAt
check("A (no reload): composer locks naming B within 3 s (Realtime)", lockA !== null && results.timings.lockOnAAfterBTakeOverMs <= 3000 && (await a.page.getByTestId('inbox-composer-locked').innerText()).includes(NAME_B), `${results.timings.lockOnAAfterBTakeOverMs} ms`)
await shots(a.page, '06-a-thread-locked-by-b')

// Double click on Assign to me (A) sends one request.
let assignPosts = 0
a.page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith(`/${ids.claim}/assign`)) assignPosts++ })
await a.page.getByTestId('inbox-assign-me').dblclick()
await waitFor(async () => (await composerMode(a.page)) === 'text', 10_000)
check('A: a double click on Assign to me sends one request and takes it back', assignPosts === 1 && assignee(ids.claim) === env.W2_STAFF_A_ID, `posts=${assignPosts}`)

// Reassign through the picker, then unassign (A on the second conversation).
await openFromList(a.page, 'unassigned', ids.open)
await a.page.getByTestId('inbox-reassign-picker').selectOption(env.W2_STAFF_B_ID)
await waitFor(async () => (await chip(a.page, 'inbox-thread-assignee')) === 'named', 10_000)
check('A: reassign to B via the picker → header names B, composer locks, DB assignee = B',
  (await a.page.getByTestId('inbox-thread-assignee').innerText()).includes(NAME_B) && (await composerMode(a.page)) === 'locked' && assignee(ids.open) === env.W2_STAFF_B_ID)
const pickerOptions = await a.page.getByTestId('inbox-reassign-picker').locator('option').allInnerTexts()
check('the picker offers restaurant A staff only, by display name (no restaurant-B user, no email)',
  pickerOptions.some((o) => o.includes(NAME_A)) && pickerOptions.some((o) => o.includes(NAME_B)) && !pickerOptions.some((o) => o.includes('@') || o.includes('inbox-002-w2-other')), pickerOptions.join(' | '))
await shots(a.page, '07-a-thread-reassigned-to-b')
await a.page.getByTestId('inbox-unassign').click()
await waitFor(async () => (await chip(a.page, 'inbox-thread-assignee')) === 'unassigned', 10_000)
check('A: unassign → header "Unassigned", composer open, DB assignee null, audit inbox.unassign',
  (await composerMode(a.page)) === 'text' && assignee(ids.open) === 'null' && audits(ids.open, 'inbox.unassign') === 1)
const chipLiveB = await waitFor(async () => (await chip(b.page, `inbox-assignee-chip-${ids.open}`)) === 'unassigned', 6000)
check("B's list row for that conversation follows without a reload", chipLiveB !== null)
check('restaurant B conversation never listed for A or B', (await a.page.getByTestId(`inbox-row-${ids.other}`).count()) === 0 && (await b.page.getByTestId(`inbox-row-${ids.other}`).count()) === 0)

// ================= Part 2: Realtime down =================
execFileSync('docker', ['stop', REALTIME])
for (const s of [a, b]) await s.page.reload()
await a.page.getByTestId('inbox-thread').waitFor({ timeout: 60_000 })
const bannerMs = await waitFor(async () => (await a.page.getByTestId('inbox-live-status').count()) === 1, 15_000)
results.timings.bannerAfterReloadMs = bannerMs
check('Realtime down: the reconnecting banner shows', bannerMs !== null && (await a.page.getByTestId('inbox-live-status').innerText()).includes('10'), await a.page.getByTestId('inbox-live-status').innerText().catch(() => ''))
await shots(a.page, '08-a-reconnecting-banner')

// Stale send: A is on `open` (unassigned on A's screen), B claims it by sending, A sends at once → 409.
await openFromList(b.page, 'open', ids.open)
await a.page.goto(`${BASE}/dashboard/inbox?c=${ids.open}`)
await a.page.getByTestId('inbox-composer-input').waitFor({ timeout: 60_000 })
const staleDraft = 'Yes, we have a vegetarian set lunch 🥗 (A, stale)'
await a.page.getByTestId('inbox-composer-input').fill(staleDraft)
await b.page.getByTestId('inbox-composer-input').fill('B answers first.')
await b.page.getByTestId('inbox-composer-send').click()
await waitFor(async () => assignee(ids.open) === env.W2_STAFF_B_ID, 10_000)
const textsBefore = staffTexts(ids.open)
await a.page.getByTestId('inbox-composer-send').click()
const raced = await waitFor(async () => (await a.page.getByTestId('inbox-composer-locked-raced').count()) === 1, 10_000)
check('A stale send → 409: composer locks with "Already assigned to <B>", draft kept, no message sent',
  raced !== null && (await a.page.getByTestId('inbox-composer-locked-raced').innerText()).includes(NAME_B) && staffTexts(ids.open) === textsBefore && assignee(ids.open) === env.W2_STAFF_B_ID,
  `texts before=${textsBefore} after=${staffTexts(ids.open)}`)
await shots(a.page, '09-a-send-refused-locked')
await a.page.getByTestId('inbox-assign-me').click()
await waitFor(async () => (await composerMode(a.page)) === 'text', 10_000)
check('A takes over after the refusal: the stale draft is back in the box, no error shown',
  (await a.page.getByTestId('inbox-composer-input').inputValue()) === staleDraft && (await a.page.getByTestId('inbox-composer-error').count()) === 0)

// Poll fallback: B (Realtime down) sees A's take-over within one 10 s poll, no reload.
const pollStart = Date.now()
const polled = await waitFor(async () => (await composerMode(b.page)) === 'locked', 13_000)
results.timings.pollCatchUpMs = polled === null ? null : Date.now() - pollStart
check("B (no reload, Realtime down): the 10 s poll locks B's composer naming A", polled !== null && (await b.page.getByTestId('inbox-composer-locked').innerText()).includes(NAME_A), `${results.timings.pollCatchUpMs} ms`)
await shots(b.page, '10-b-locked-by-poll-banner')

// ================= Part 3: Realtime back =================
execFileSync('docker', ['start', REALTIME])
const backMs = await waitFor(async () => (await a.page.getByTestId('inbox-live-status').count()) === 0, 60_000)
results.timings.bannerGoneAfterRestartMs = backMs
check('Realtime back: the banner goes without a reload', backMs !== null, `${backMs} ms`)

writeFileSync(join(OUT, 'walk-results.json'), JSON.stringify({ ...results, finished: new Date().toISOString() }, null, 2))
await browser.close()
const failed = results.checks.filter((c) => !c.ok).length
const blocking = results.audits.reduce((n, x) => n + x.blocking.length, 0)
console.log(`\n${results.checks.length - failed}/${results.checks.length} checks passed; layout blocking findings: ${blocking}; console errors: ${results.console.length}; 5xx: ${results.failedRequests.length}`)
process.exit(failed > 0 ? 1 : 0)
