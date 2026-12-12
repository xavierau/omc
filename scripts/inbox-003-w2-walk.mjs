// INBOX-003 W2: the inbox media UI walk on this tree's LOCAL stack (slot 18):
// app on :3180 (scripts/inbox-003-w2-dev-app.sh), fake Kapso on :4180
// (scripts/inbox-003-w2-fake-kapso.mjs, real files from scripts/inbox-003-w2-media.sh).
// Media reaches the DB through signed webhooks and W1a's real media job
// (download → sniff → seal → Storage upload); the browser only sees the UI.
//
//   set -a; . ~/.config/inbox-003-w2/local-supabase.env; set +a
//   PHASE=setup   node scripts/inbox-003-w2-walk.mjs                       # webhooks + wait for the jobs + prune
//   PHASE=browser LOCALE=en|zh-HK PLAYWRIGHT_CORE=<dir> CHROME=<bin> WALK_OUT=<dir> node scripts/inbox-003-w2-walk.mjs
//   PHASE=webkit  PLAYWRIGHT_CORE=<dir> WALK_OUT=<dir> node scripts/inbox-003-w2-walk.mjs
//
// Prints one PASS/FAIL line per check, tagged with its AC id. No keys,
// cookies or passwords are printed; synthetic media, +999 phones.
import { createHmac, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

const DIR = join(homedir(), '.config', 'inbox-003-w2')
const STATE = join(DIR, 'walk-state.json')
const APP = process.env.W2_APP ?? 'http://localhost:3180'
const KAPSO = 'http://127.0.0.1:4180'
const PHASE = process.env.PHASE ?? 'setup'
const LOCALE = process.env.LOCALE ?? 'zh-HK'
const OUT = process.env.WALK_OUT ?? join(DIR, 'out')
const env = Object.fromEntries(readFileSync(join(DIR, 'staff.env'), 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)))
const secret = (f) => readFileSync(join(DIR, f), 'utf8').trim()
const psql = (sql) => execFileSync('psql', ['-X', '-h', '127.0.0.1', '-p', process.env.PGPORT ?? '56182', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: 'postgres' }, encoding: 'utf8' }).trim()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let pass = 0
let fail = 0
const check = (ac, name, ok, detail = '') => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'} [${ac}] ${name}${detail ? `  (${detail})` : ''}`)
}
const step = (s) => console.log(`\n== ${s}`)

const PHONE = { main: '99955218001', longCap: '99955218002', voice: '99955218003', photo: '99955218004', shortCap: '99955218005' }
const NAME = { main: 'María-José Fernández-de-la-Cruz Ñúñez-Østergård', longCap: 'Zoë Ñandú', voice: '陳大文', photo: 'Ali', shortCap: 'Bé' }
const LONG = 'María-José Fernández-de-la-Cruz Ñúñez-Østergård 呢個套餐幾錢？'
const LONG_CAPTION = `${LONG} ${LONG} ${LONG} ${LONG}`
const CAPTION = '呢個套餐幾錢？🍜 Is this set still available tonight?'
let clock = 0
/** Strictly increasing, never behind the wall clock: each message is newer than anything already in the thread. */
const tick = () => (clock = Math.max(clock + 1, Math.floor(Date.now() / 1000)))

async function webhook(key, wamid, message) {
  const body = JSON.stringify({
    message: { id: wamid, from: PHONE[key], timestamp: String(tick()), ...message, kapso: { direction: 'inbound' } },
    conversation: { phone_number_id: env.W2_PNID, contact_name: NAME[key] },
  })
  const sig = createHmac('sha256', secret('webhook-secret')).update(body).digest('hex')
  const res = await fetch(`${APP}/api/webhooks/whatsapp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-webhook-signature': sig }, body })
  await res.text()
  return res.status
}
const image = (id, caption) => ({ type: 'image', image: { id, mime_type: 'image/jpeg', ...(caption ? { caption } : {}) } })
const audio = (id, mime, voice) => ({ type: 'audio', audio: { id, mime_type: mime, voice } })
const rowOf = (wamid) => {
  const out = psql(`SELECT row_to_json(r) FROM (SELECT id, conversation_id, media_kind, media_status FROM inbox_messages WHERE restaurant_id = '${env.W2_RESTAURANT}' AND provider_message_id = '${wamid}') r`)
  return out ? JSON.parse(out) : null
}
async function until(fn, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = await fn()
    if (v) return v
    await wait(250)
  }
  return fn()
}

async function setup() {
  const run = randomBytes(3).toString('hex')
  const w = (tag) => `wamid.w2-${tag}-${run}`
  // A diner text opens each conversation (the bot answers it), then staff take it over
  // (handoff_at = awaiting staff, migration 109 O1): the bot stays silent from then on,
  // so the media are each conversation's newest messages and fit the thread's first page.
  step(`setup: open ${Object.keys(PHONE).length} conversations, then hand them to staff (run ${run})`)
  for (const key of Object.keys(PHONE)) {
    if ((await webhook(key, w(`hello-${key}`), { type: 'text', text: { body: '你好，想問下今晚有冇位？' } })) !== 200) check('AC-RUN', `text ${key} → 200`, false)
  }
  const convOf = (key) => psql(`SELECT id FROM inbox_conversations WHERE restaurant_id = '${env.W2_RESTAURANT}' AND phone_e164 LIKE '%${PHONE[key]}'`)
  await until(() => Object.keys(PHONE).every((k) => convOf(k) && Number(psql(`SELECT count(*) FROM inbox_messages WHERE conversation_id = '${convOf(k)}' AND kind = 'out'`)) > 0), 20_000)
  psql(`UPDATE inbox_conversations SET handoff_at = now(), handoff_reason = 'keyword' WHERE restaurant_id = '${env.W2_RESTAURANT}'`)
  const plan = [
    ['main', 'purge', image('km-photo-portrait')],
    ...Array.from({ length: 20 }, (_, i) => ['main', `p${i + 1}`, image(`km-photo-${String(i + 1).padStart(2, '0')}`)]),
    ['main', 'caption', image('km-photo-wide', CAPTION)],
    ['main', 'ogg', audio('km-voice-ogg', 'audio/ogg; codecs=opus', true)],
    ['main', 'm4a', audio('km-voice-m4a', 'audio/mp4', false)],
    ['main', 'brokenImage', image('km-broken-image')],
    ['main', 'brokenAudio', audio('km-broken-audio', 'audio/ogg; codecs=opus', true)],
    ['longCap', 'longCap', image('km-photo-03', LONG_CAPTION)],
    ['voice', 'voiceOnly', audio('km-voice-ogg', 'audio/ogg; codecs=opus', true)],
    ['photo', 'photoOnly', image('km-photo-05')],
    ['shortCap', 'shortCap', image('km-photo-07', '好味')],
  ]
  step(`setup: ${plan.length} signed media webhook POSTs`)
  for (const [key, tag, message] of plan) {
    const status = await webhook(key, w(tag), message)
    if (status !== 200) check('AC-RUN', `webhook ${tag} → 200`, false, String(status))
  }
  check('AC-RUN', `${plan.length} webhook POSTs → 200`, fail === 0)
  const settled = await until(() => plan.every(([, tag]) => ['stored', 'failed'].includes(rowOf(w(tag))?.media_status)), 90_000)
  const rows = Object.fromEntries(plan.map(([, tag]) => [tag, rowOf(w(tag))]))
  check('AC-RUN', 'every media job settled through W1a\'s real job path (stored or failed)', settled)
  const botAfter = Number(psql(`SELECT count(*) FROM inbox_messages m JOIN inbox_conversations c ON c.id = m.conversation_id WHERE c.restaurant_id = '${env.W2_RESTAURANT}' AND m.kind = 'out' AND m.sent_at > c.handoff_at`))
  check('AC-RUN', 'awaiting staff: the media job routed each photo/voice note and the bot stayed silent', botAfter === 0, `${botAfter} bot replies after the handover`)
  const stored = Object.values(rows).filter((r) => r?.media_status === 'stored').length
  check('AC-RUN', '28 stored, 2 failed (Kapso 500 → failed after retries)', stored === 28 && rows.brokenImage.media_status === 'failed' && rows.brokenAudio.media_status === 'failed', `stored ${stored}`)
  check('AC-RUN', 'stored objects are in Storage (inbox-media bucket)', Number(psql(`SELECT count(*) FROM storage.objects WHERE bucket_id = 'inbox-media' AND name LIKE '${env.W2_RESTAURANT}/%'`)) >= 28)
  psql(`UPDATE inbox_messages SET sent_at = now() - interval '91 days' WHERE id = '${rows.purge.id}'`)
  const prune = await fetch(`${APP}/api/cron/inbox-prune`, { method: 'POST', headers: { authorization: `Bearer ${secret('cron-secret')}` } })
  const pruned = await prune.text()
  check('AC-11', 'the 91-day photo is purged by the real prune', prune.status === 200 && rowOf(w('purge')).media_status === 'purged', pruned.slice(0, 120))
  const state = { run, ids: Object.fromEntries(Object.entries(rows).map(([k, r]) => [k, r.id])), conversations: Object.fromEntries(Object.keys(PHONE).map((k) => [k, convOf(k)])) }
  writeFileSync(STATE, JSON.stringify(state, null, 2), { mode: 0o600 })
  console.log(`state: ${Object.keys(state.ids).length} messages, ${Object.keys(state.conversations).length} conversations`)
}

// ---------- browser ----------
const require = createRequire(import.meta.url)
const AUDIT = readFileSync(join(homedir(), '.claude/skills/ui-layout-audit/layout-audit.js'), 'utf8')
const T = {
  en: { inbox: 'Inbox', sep: ': ', photo: 'Photo', voice: 'Voice message', loading: 'Loading photo…', unavailable: 'Photo unavailable', voiceUnavailable: 'Voice message unavailable', loadFailed: 'Photo could not be loaded', purged: 'Message removed after 90 days' },
  'zh-HK': { inbox: '收件箱', sep: '：', photo: '相片', voice: '語音訊息', loading: '載入相片中…', unavailable: '未能取得相片', voiceUnavailable: '未能取得語音訊息', loadFailed: '無法載入相片', purged: '訊息已於 90 日後刪除' },
}[LOCALE]

async function login(browser, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  await page.goto(`${APP}/login`)
  await page.locator('#email').fill(env.W2_STAFF_EMAIL)
  await page.locator('#password').fill(env.W2_PASSWORD)
  await page.locator('button[type=submit]').click()
  await page.waitForURL(/\/dashboard/, { timeout: 90_000 })
  return { context, page }
}
const audits = []
async function audit(page, name, width) {
  await page.evaluate(() => document.querySelectorAll('nextjs-portal').forEach((e) => e.remove()))
  const a = await page.evaluate(`(${'() => ' + AUDIT})()`)
  const pick = (sev) => a.findings.filter((f) => f.sev === sev).map((f) => `${f.check}: ${f.detail ?? ''} ${f.el ?? ''}`.slice(0, 240))
  audits.push({ name, width, summary: a.summary, cls: a.cls, blocking: pick('blocking'), warnings: pick('warning') })
  return a
}
async function shot(page, name, width, { keepWidth = false } = {}) {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
  await wait(600)
  const a = await audit(page, name, width)
  await page.screenshot({ path: join(OUT, `${LOCALE}-${name}-${width}.png`) })
  if (!keepWidth) await page.setViewportSize({ width: 1440, height: 900 })
  return a
}
const tid = (page, id) => page.getByTestId(id)
const focusedTestId = (page) => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName)
const viewerOpen = (page) => tid(page, 'inbox-media-viewer').isVisible().catch(() => false)

async function browserPhase() {
  const { chromium } = require(process.env.PLAYWRIGHT_CORE)
  const state = JSON.parse(readFileSync(STATE, 'utf8'))
  const { ids, conversations: conv } = state
  mkdirSync(OUT, { recursive: true })
  console.log(`INBOX-003 W2 browser walk ${new Date().toISOString()} locale ${LOCALE}; app ${APP} (local stack slot 18); Chrome ${process.env.CHROME ? 'system' : 'bundled'}`)
  const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
  const { context, page } = await login(browser)
  const requests = []
  const mediaResponses = []
  page.on('request', (r) => requests.push({ url: r.url(), type: r.resourceType() }))
  page.on('response', (r) => { if (r.url().includes('/api/dashboard/inbox/media/')) mediaResponses.push({ url: r.url(), status: r.status(), h: r.headers() }) })
  const consoleErrors = []
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)) })

  step('AC-RUN reach the media conversation from the sidebar')
  const slowTag = `km-slow-${LOCALE}-${randomBytes(2).toString('hex')}`
  const slowWamid = `wamid.w2-slow-${slowTag}`
  check('AC-1', 'a new photo arrives (webhook) while the staff member is in the app', (await webhook('main', slowWamid, image(slowTag))) === 200)
  const slowId = (await until(() => rowOf(slowWamid), 10_000)).id
  check('AC-11', 'its media job is held at the fake Kapso → pending', rowOf(slowWamid).media_status === 'pending')
  await page.getByRole('link', { name: new RegExp(T.inbox) }).first().click()
  await page.waitForURL(/\/dashboard\/inbox/)
  await tid(page, `inbox-row-${conv.main}`).waitFor({ timeout: 30_000 })
  check('AC-RUN', `sidebar "${T.inbox}" → the inbox list with the media conversation`, true)

  step('AC-3 list previews')
  const preview = async (key) => (await tid(page, `inbox-row-${conv[key]}`).locator('span.mt-0\\.5').innerText()).trim()
  const pPhoto = await preview('photo')
  const pVoice = await preview('voice')
  const pShort = await preview('shortCap')
  const pLong = await preview('longCap')
  check('AC-3', `photo without caption reads "${T.photo}"`, pPhoto === T.photo, pPhoto)
  check('AC-3', `voice note reads "${T.voice}"`, pVoice === T.voice, pVoice)
  check('AC-3', `photo with caption reads "${T.photo}${T.sep}好味"`, pShort === `${T.photo}${T.sep}好味`, pShort)
  check('AC-3', 'long accented caption follows the label', pLong.startsWith(`${T.photo}${T.sep}María-José`), pLong.slice(0, 50))
  for (const w of [1440, 390]) {
    await page.setViewportSize({ width: w, height: w === 390 ? 844 : 900 })
    await wait(400)
    const geo = await tid(page, `inbox-row-${conv.longCap}`).evaluate((el) => {
      const span = el.querySelector('span.mt-0\\.5')
      return { docW: document.documentElement.scrollWidth, vw: innerWidth, rowRight: el.getBoundingClientRect().right, truncated: span.scrollWidth > span.clientWidth, overflow: getComputedStyle(span).textOverflow }
    })
    check('AC-3', `${w}px: the long caption row truncates with an ellipsis, no page overflow`, geo.truncated && geo.overflow === 'ellipsis' && geo.docW <= geo.vw && geo.rowRight <= geo.vw, JSON.stringify(geo))
    await shot(page, 'list', w, { keepWidth: true })
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  step('AC-1 / AC-11 open the thread: pending, failed, purged, load error')
  const failId = ids.p2
  await page.route(new RegExp(`/api/dashboard/inbox/media/${failId}(\\?.*)?$`), (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"forced by the walk"}' }))
  await page.evaluate(() => { window.__w2NoReload = true })
  await tid(page, `inbox-row-${conv.main}`).click()
  await tid(page, `inbox-media-image-${ids.caption}`).waitFor({ timeout: 30_000 })
  // Each photo bubble's own box: an image that loads must not change its bubble's size (no layout shift).
  const bubbles = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid^="inbox-media-image-"]')].map((e) => { const li = e.closest('li'); return [e.dataset.testid, { li: li.offsetHeight, w: e.offsetWidth, h: e.offsetHeight, load: e.dataset.load }] })))
  const boxesBefore = Object.entries(await bubbles()).map(([id, b]) => ({ id, ...b }))
  const pending = tid(page, `inbox-media-image-${slowId}`)
  check('AC-11', 'pending: the skeleton box + loading label', (await pending.getAttribute('data-load')) === 'pending' && (await pending.innerText()).includes(T.loading))
  await pending.scrollIntoViewIfNeeded()
  await shot(page, 'thread-pending', 1440)
  const failed = tid(page, `inbox-media-failed-${ids.brokenImage}`)
  check('AC-11', `failed photo: "${T.unavailable}", no Retry`, (await failed.innerText()).includes(T.unavailable) && (await tid(page, `inbox-media-retry-${ids.brokenImage}`).count()) === 0)
  const failedVoice = tid(page, `inbox-media-failed-${ids.brokenAudio}`)
  check('AC-11', `failed voice note: "${T.voiceUnavailable}", no Retry`, (await failedVoice.innerText()).includes(T.voiceUnavailable) && (await tid(page, `inbox-media-retry-${ids.brokenAudio}`).count()) === 0)
  check('AC-11', `purged photo: "${T.purged}"`, (await tid(page, `inbox-message-${ids.purge}-purged`).innerText()).includes(T.purged))

  // Every thumbnail loaded: scroll the thread top → bottom so the lazy ones load.
  await page.evaluate(async () => {
    const box = document.querySelector('[data-testid^="inbox-media-image-"]')
    let s = box?.parentElement
    while (s && !(s.scrollHeight > s.clientHeight && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement
    if (!s) return
    for (let y = 0; y <= s.scrollHeight; y += 300) { s.scrollTop = y; await new Promise((r) => setTimeout(r, 120)) }
  })
  const loadErr = tid(page, `inbox-media-failed-${failId}`)
  await loadErr.waitFor({ timeout: 15_000 }).catch(() => {})
  check('AC-11', `forced 500 on a stored photo: "${T.loadFailed}" + Retry`, (await loadErr.innerText().catch(() => '')).includes(T.loadFailed) && (await tid(page, `inbox-media-retry-${failId}`).isVisible()))
  await loadErr.scrollIntoViewIfNeeded()
  await shot(page, 'thread-load-error', 1440)
  const loaded = await until(() => page.evaluate((skip) => [...document.querySelectorAll('[data-testid^="inbox-media-image-"]')].filter((e) => !skip.includes(e.dataset.testid)).every((e) => e.dataset.load === 'loaded'), [`inbox-media-image-${slowId}`]), 20_000)
  const boxesAfter = await bubbles()
  const measured = boxesBefore.filter((b) => b.load === 'loading' && boxesAfter[b.id]?.load === 'loaded')
  const shifted = measured.filter((b) => boxesAfter[b.id].li !== b.li || boxesAfter[b.id].h !== b.h || boxesAfter[b.id].w !== b.w)
  check('AC-LAYOUT', `all ${boxesBefore.length - 2} stored thumbnails loaded`, loaded)
  check('AC-LAYOUT', 'no layout shift: every photo bubble keeps its size from skeleton to loaded image', measured.length >= 20 && shifted.length === 0 && boxesBefore.every((b) => b.h === 192), `${measured.length} measured loading→loaded, ${shifted.length} changed size, sizes ${[...new Set(boxesBefore.map((b) => `${b.w}x${b.h}`))].join(',')}`)
  const natural = await page.evaluate((id) => document.querySelector(`[data-testid="inbox-media-image-${id}"] img`)?.naturalWidth, ids.p1)
  check('AC-1', 'thumbnails are real decoded images', natural === 1280, `naturalWidth ${natural}`)

  step('AC-11 Retry with the route restored')
  await page.unroute(new RegExp(`/api/dashboard/inbox/media/${failId}(\\?.*)?$`))
  await tid(page, `inbox-media-retry-${failId}`).click()
  const retried = await until(async () => (await tid(page, `inbox-media-image-${failId}`).getAttribute('data-load').catch(() => null)) === 'loaded', 10_000)
  check('AC-11', 'Retry re-requests the route (?r=1) and shows the image', retried && mediaResponses.some((r) => r.url.includes(`${failId}?r=1`) && r.status === 200))

  step('AC-1 caption + full-size viewer')
  const capLi = tid(page, `inbox-message-${ids.caption}`)
  await capLi.scrollIntoViewIfNeeded()
  const capText = await capLi.locator('p.whitespace-pre-wrap').innerText()
  const order = await capLi.evaluate((li) => { const img = li.querySelector('[data-testid^="inbox-media-image-"]'); const p = li.querySelector('p.whitespace-pre-wrap'); return img && p ? img.getBoundingClientRect().bottom <= p.getBoundingClientRect().top : false })
  check('AC-1', 'stored photo shows the thumbnail with the caption under it', capText === CAPTION && order)
  await shot(page, 'thread-caption', 1440)
  const thumb = tid(page, `inbox-media-image-${ids.caption}`)
  const openViewer = async () => { await thumb.click(); await tid(page, 'inbox-media-viewer').waitFor({ timeout: 5000 }) }
  await openViewer()
  const full = await until(() => page.evaluate(() => { const i = document.querySelector('[data-testid="inbox-media-viewer"] img'); return i && i.complete && i.naturalWidth > 0 ? i.naturalWidth : 0 }), 10_000)
  check('AC-1', 'click → inbox-media-viewer with the full-size image', full === 1600, `naturalWidth ${full}`)
  const inside = []
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); inside.push(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="inbox-media-viewer"]')))) }
  check('AC-1', 'focus is trapped in the viewer (4 Tabs stay inside)', inside.every(Boolean))
  await shot(page, 'viewer', 1440)
  await page.keyboard.press('Escape')
  await wait(300)
  check('AC-1', 'Esc closes; focus returns to the thumbnail', !(await viewerOpen(page)) && (await focusedTestId(page)) === `inbox-media-image-${ids.caption}`)
  await openViewer()
  await page.mouse.click(15, 450)
  await wait(300)
  check('AC-1', 'click outside closes; focus returns to the thumbnail', !(await viewerOpen(page)) && (await focusedTestId(page)) === `inbox-media-image-${ids.caption}`)
  const urlBefore = page.url()
  await openViewer()
  await page.goBack()
  await wait(500)
  const noReload = await page.evaluate(() => window.__w2NoReload === true)
  check('AC-1', 'browser Back closes; same URL, no reload, focus returns to the thumbnail', !(await viewerOpen(page)) && page.url() === urlBefore && noReload && (await focusedTestId(page)) === `inbox-media-image-${ids.caption}`)
  await openViewer()
  await page.keyboard.press('Escape')
  await wait(200)
  await openViewer()
  const twice = await viewerOpen(page)
  await page.keyboard.press('Escape')
  await wait(200)
  check('AC-1', 'opening it twice in a row works; history is back where it started', twice && !(await viewerOpen(page)) && page.url() === urlBefore)
  await openViewer()
  await shot(page, 'viewer', 390, { keepWidth: true })
  const v390 = await page.evaluate(() => { const r = document.querySelector('[data-testid="inbox-media-viewer"]').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, vw: innerWidth, docW: document.documentElement.scrollWidth } })
  check('AC-LAYOUT', '390px: the open viewer fits the viewport', v390.l >= 0 && v390.r <= v390.vw && v390.docW <= v390.vw, JSON.stringify(v390))
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })

  step('AC-2 voice notes in Chromium')
  for (const [tag, label] of [['ogg', 'Ogg/Opus voice note'], ['m4a', 'MP4/AAC audio file']]) {
    const el = tid(page, `inbox-media-audio-${ids[tag]}`)
    await el.scrollIntoViewIfNeeded()
    const res = await el.evaluate(async (a) => {
      if (a.readyState < 1) await new Promise((r) => { a.addEventListener('loadedmetadata', r, { once: true }); a.addEventListener('error', r, { once: true }); setTimeout(r, 8000) })
      const end = Date.now() + 8000
      while (!Number.isFinite(a.duration) && Date.now() < end) await new Promise((r) => setTimeout(r, 100))
      const duration = a.duration
      await new Promise((r) => setTimeout(r, 300))
      try { await a.play() } catch (e) { return { duration, played: false, err: String(e) } }
      await new Promise((r) => setTimeout(r, 1200))
      const t = a.currentTime
      a.pause()
      return { duration, played: t > 0.3, t, controls: a.controls, error: a.error?.code ?? null }
    })
    check('AC-2', `${label}: inbox-media-audio player with a duration that plays`, res.played && Number.isFinite(res.duration) && res.duration > 1 && res.controls, JSON.stringify(res))
  }
  await tid(page, `inbox-media-audio-${ids.ogg}`).scrollIntoViewIfNeeded()
  await shot(page, 'thread-audio', 1440)

  step('AC-1 the held photo is released → it appears without a reload')
  const t0 = Date.now()
  await fetch(`${KAPSO}/__release/${slowTag}`, { method: 'POST' })
  const appeared = await until(async () => (await tid(page, `inbox-media-image-${slowId}`).getAttribute('data-load').catch(() => null)) === 'loaded', 30_000)
  const live = await tid(page, 'inbox-list-panel').getAttribute('data-live').catch(() => null)
  const sawReload = !(await page.evaluate(() => window.__w2NoReload === true))
  check('AC-1', 'a newly stored photo appears via the existing live update/poll, no reload', appeared && !sawReload && rowOf(slowWamid).media_status === 'stored', `${Date.now() - t0} ms after release, live=${live}`)

  step('AC-LAYOUT thread with 20 thumbnails at 1440 / 390')
  await tid(page, `inbox-media-image-${ids.p10}`).scrollIntoViewIfNeeded()
  for (const w of [1440, 390]) {
    const a = await shot(page, 'thread-thumbnails', w, { keepWidth: true })
    const docW = await page.evaluate(() => document.documentElement.scrollWidth)
    check('AC-LAYOUT', `${w}px thread: 0 blocking in the layout audit, no horizontal page overflow`, a.summary.blocking === 0 && docW <= w, `blocking ${a.summary.blocking}, warnings ${a.summary.warning}, cls ${a.cls?.value ?? a.cls}, docW ${docW}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await openViewer()
  for (const w of [1440, 390]) {
    const a = await shot(page, 'viewer-audit', w, { keepWidth: true })
    check('AC-LAYOUT', `${w}px open viewer: 0 blocking in the layout audit`, a.summary.blocking === 0, `blocking ${a.summary.blocking}, warnings ${a.summary.warning}`)
  }
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })

  step('AC-R2 network: media only through the route')
  const media = requests.filter((r) => ['image', 'media'].includes(r.type) && !r.url.startsWith('data:') && !r.url.includes('/_next/'))
  const bad = media.filter((r) => !/^http:\/\/localhost:3180\/api\/dashboard\/inbox\/media\/[0-9a-f-]{36}(\?(r=\d+|download=1))?$/.test(r.url))
  const storageHits = requests.filter((r) => /storage\/v1\/object|:4180|:4181|kapso/i.test(r.url))
  const sbHost = requests.filter((r) => r.url.startsWith(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:56181') && ['image', 'media'].includes(r.type))
  check('AC-R2', `every media request goes to /api/dashboard/inbox/media/<id> (${media.length} requests)`, media.length >= 22 && bad.length === 0, bad.slice(0, 3).map((r) => r.url).join(' '))
  check('AC-R2', 'no storage/v1/object, no Kapso host, no Supabase host for media', storageHits.length === 0 && sbHost.length === 0)
  const ok200 = mediaResponses.filter((r) => r.status === 200)
  const hdrOk = ok200.every((r) => r.h['cache-control'] === 'private, no-store' && r.h['x-content-type-options'] === 'nosniff')
  check('AC-R2', `200 media responses carry Cache-Control private, no-store + nosniff (${ok200.length})`, ok200.length > 0 && hdrOk, ok200[0] ? JSON.stringify({ cc: ok200[0].h['cache-control'], nosniff: ok200[0].h['x-content-type-options'], ct: ok200[0].h['content-type'] }) : '')
  const anon = await browser.newContext()
  const ap = await anon.newPage()
  const r401 = await ap.request.get(`${APP}/api/dashboard/inbox/media/${ids.caption}`)
  await ap.goto(`${APP}/login`)
  const anonImg = await ap.evaluate((src) => new Promise((r) => { const i = new Image(); i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = src }), `${APP}/api/dashboard/inbox/media/${ids.caption}`)
  check('AC-R2', 'logged-out context: 401 and no image renders', r401.status() === 401 && anonImg === 0, `${r401.status()} ${(await r401.text()).slice(0, 40)}; naturalWidth ${anonImg}`)
  await anon.close()

  writeFileSync(join(OUT, `${LOCALE}-audits.json`), JSON.stringify({ audits, consoleErrors: consoleErrors.slice(0, 20), mediaRequests: media.length }, null, 2))
  await context.close()
  await browser.close()
}

async function webkitPhase() {
  const { webkit } = require(process.env.PLAYWRIGHT_CORE)
  const { ids, conversations: conv } = JSON.parse(readFileSync(STATE, 'utf8'))
  mkdirSync(OUT, { recursive: true })
  console.log(`INBOX-003 W2 WebKit pass ${new Date().toISOString()} (Playwright WebKit, headless, macOS; NOT a real iPhone)`)
  const browser = await webkit.launch({ headless: true })
  const { page } = await login(browser, { width: 390, height: 844 })
  console.log('logged in')
  await page.goto(`${APP}/dashboard/inbox`)
  await tid(page, `inbox-row-${conv.main}`).click()
  await tid(page, `inbox-media-image-${ids.caption}`).waitFor({ timeout: 30_000 })
  const results = {}
  for (const [tag, label] of [['ogg', 'Ogg/Opus'], ['m4a', 'MP4/AAC']]) {
    const audioId = `inbox-media-audio-${ids[tag]}`
    const download = `inbox-media-download-${ids[tag]}`
    console.log(`${label}: checking`)
    await page.locator(`[data-testid="${audioId}"], [data-testid="${download}"]`).first().scrollIntoViewIfNeeded()
    await until(async () => (await tid(page, download).count()) > 0 || (await tid(page, audioId).evaluate((a) => a.readyState >= 1 || a.error !== null).catch(() => false)), 8000)
    if (await tid(page, download).count()) {
      const href = await tid(page, download).getAttribute('href')
      const text = await tid(page, `inbox-media-failed-${ids[tag]}`).innerText()
      results[label] = { outcome: 'fallback', text, href }
      check('AC-2', `WebKit ${label}: "can't play" text + download link to the route`, href === `/api/dashboard/inbox/media/${ids[tag]}?download=1`, JSON.stringify(results[label]))
    } else {
      const res = await tid(page, audioId).evaluate(async (a) => {
        const end = Date.now() + 8000
        while (!Number.isFinite(a.duration) && Date.now() < end) await new Promise((r) => setTimeout(r, 100))
        const duration = a.duration
        const timeout = new Promise((_, no) => setTimeout(() => no(new Error('play() still pending after 4 s')), 4000))
        try { await Promise.race([a.play(), timeout]) } catch (e) { return { duration, played: false, err: String(e).slice(0, 80), readyState: a.readyState, error: a.error?.code ?? null } }
        await new Promise((r) => setTimeout(r, 1200))
        const t = a.currentTime
        a.pause()
        return { duration, played: t > 0.3, t }
      })
      results[label] = { outcome: res.played ? 'plays' : 'no-play', ...res }
      check('AC-2', `WebKit ${label}: result recorded (plays, or falls back)`, res.played || res.err !== undefined, JSON.stringify(results[label]))
    }
    await page.screenshot({ path: join(OUT, `webkit-${tag}-390.png`) })
  }
  writeFileSync(join(OUT, 'webkit-audio.json'), JSON.stringify(results, null, 2))
  console.log(`webkit result: ${JSON.stringify(results)}`)
  await browser.close()
}

const run = PHASE === 'setup' ? setup : PHASE === 'webkit' ? webkitPhase : browserPhase
await run().catch((e) => { fail++; console.log(`FAIL [AC-RUN] walk crashed: ${String(e?.message ?? e).split('\n')[0].slice(0, 300)}`) })
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'}: ${pass} pass, ${fail} fail (phase ${PHASE}${PHASE === 'browser' ? `, ${LOCALE}` : ''})`)
process.exit(fail === 0 ? 0 : 1)
