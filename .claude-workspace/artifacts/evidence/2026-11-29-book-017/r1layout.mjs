// BOOK-017 R1 L1 driver (Playwright, cached Chromium), local app on :3170 (local walk stack only).
//   login                      -> saves the signed-in state (STATE), password from PWFILE
//   audit <prefix> <width>     -> Bookings table view: layout-audit.js + a clip/occlusion probe on every
//                                 [data-testid] in the bookings table, full-page + table screenshots
import { chromium } from 'playwright-core'
import os from 'node:os'
import fs from 'node:fs'
const EXE = `${os.homedir()}/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const BASE = 'http://localhost:3170'
const EV = process.env.EVID
const STATE = process.env.STATE
const AUDIT = fs.readFileSync(`${os.homedir()}/.claude/skills/ui-layout-audit/layout-audit.js`, 'utf8')
const ROWS = (process.env.ROWS ?? '').split(',').filter(Boolean)
const [cmd, ...a] = process.argv.slice(2)
const browser = await chromium.launch({ executablePath: EXE, headless: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const errors = []
async function page(width) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: width < 600 ? 2 : 1, ...(fs.existsSync(STATE) ? { storageState: STATE } : {}) })
  const p = await ctx.newPage()
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)) })
  p.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`))
  return p
}
// Every [data-testid] inside the bookings table: the part of its box hidden by an overflow ancestor or the
// viewport's right edge (clipPx), and whether its centre is hit-testable (occluded) once scrolled into view.
function probe() {
  const root = document.querySelector('[data-testid="bookings-table"]')
  if (!root) return { error: 'no bookings-table' }
  const out = []
  const container = root.querySelector('[data-slot="table-container"]')
  for (const el of root.querySelectorAll('[data-testid]')) {
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) continue
    let left = Math.max(r.left, 0), right = Math.min(r.right, window.innerWidth), top = r.top, bottom = r.bottom
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p)
      if (cs.overflowX !== 'visible') { const pr = p.getBoundingClientRect(); left = Math.max(left, pr.left); right = Math.min(right, pr.right) }
      if (cs.overflowY !== 'visible') { const pr = p.getBoundingClientRect(); top = Math.max(top, pr.top); bottom = Math.min(bottom, pr.bottom) }
    }
    const clipX = Math.max(0, r.width - Math.max(0, right - left))
    const clipY = Math.max(0, r.height - Math.max(0, bottom - top))
    out.push({ testid: el.getAttribute('data-testid'), interactive: el.matches('button,a,input,select,[role=button]'), x: Math.round(r.left), w: Math.round(r.width), clipX: Math.round(clipX), clipY: Math.round(clipY) })
  }
  return {
    viewport: window.innerWidth,
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    tableScroll: container ? { scrollWidth: container.scrollWidth, clientWidth: container.clientWidth } : null,
    elements: out.length,
    clipped: out.filter((e) => e.clipX > 1 || e.clipY > 1),
  }
}
async function occlusion(p) {
  const hits = []
  const ids = await p.$$eval('[data-testid="bookings-table"] button[data-testid], [data-testid="bookings-table"] [data-testid$="-deposit-failure"]', (els) => els.map((e) => e.getAttribute('data-testid')))
  for (const id of ids) {
    const loc = p.locator(`[data-testid="${id}"]`).first()
    await loc.scrollIntoViewIfNeeded()
    const ok = await loc.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return !!t && (t === el || el.contains(t))
    })
    if (!ok) hits.push(id)
  }
  return { checked: ids.length, occluded: hits }
}
try {
  if (cmd === 'login') {
    const p = await page(1280)
    await p.goto(`${BASE}/login`)
    await p.locator('#email').fill('walk-admin@example.test')
    await p.locator('#password').fill(fs.readFileSync(process.env.PWFILE, 'utf8').trim())
    await p.locator('button[type=submit]').click()
    await p.waitForURL(/\/dashboard/, { timeout: 60000 })
    await p.context().storageState({ path: STATE })
    console.log(JSON.stringify({ login: 'ok' }))
  } else if (cmd === 'audit') {
    const [prefix, w] = a
    const width = Number(w)
    const p = await page(width)
    await p.goto(`${BASE}/dashboard/bookings?view=table`)
    await p.getByTestId(`booking-deposit-badge-${ROWS[0]}`).first().waitFor({ timeout: 60000 })
    await sleep(1500)
    const audit = await p.evaluate(AUDIT)
    const clip = await p.evaluate(probe)
    const occ = await occlusion(p)
    await p.evaluate(() => window.scrollTo(0, 0))
    await sleep(300)
    await p.screenshot({ path: `${EV}/${prefix}-page.png`, fullPage: true })
    // The refund_failed / refunded_elsewhere rows, in view.
    await p.getByTestId(`booking-deposit-badge-${ROWS[0]}`).first().scrollIntoViewIfNeeded()
    await p.evaluate(() => window.scrollBy(0, -120))
    await sleep(300)
    await p.screenshot({ path: `${EV}/${prefix}.png` })
    const rows = {}
    for (const id of ROWS) {
      const has = async (t) => (await p.getByTestId(t).count()) > 0
      rows[id] = {
        state: await p.getByTestId(`booking-deposit-badge-${id}`).first().getAttribute('data-state'),
        reason: (await has(`booking-row-${id}-deposit-failure`)) ? await p.getByTestId(`booking-row-${id}-deposit-failure`).first().getAttribute('data-reason') : null,
        retry: await has(`booking-row-${id}-refund-retry`), refundedElsewhere: await has(`booking-row-${id}-refunded-elsewhere`),
      }
    }
    fs.writeFileSync(`${EV}/${prefix}-audit.json`, JSON.stringify({ audit, clip, occlusion: occ }, null, 1))
    const bySev = (s) => audit.findings.filter((f) => f.sev === s).map((f) => `${f.check} ${f.el ?? ''}`.slice(0, 160))
    console.log(JSON.stringify({ prefix, width, summary: audit.summary, blocking: bySev('blocking'), warning: bySev('warning'), pageOverflow: clip.pageOverflow, tableScroll: clip.tableScroll, probed: clip.elements, clipped: clip.clipped, occlusion: occ, rows, errors }))
  }
} finally {
  await browser.close()
}
