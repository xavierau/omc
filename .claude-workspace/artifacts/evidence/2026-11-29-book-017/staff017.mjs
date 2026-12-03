// BOOK-017 walk staff driver (Playwright, cached Chromium), local app on :3170.
//   login                         -> saves the signed-in state
//   decline <id>                  -> Bookings table, Decline + Send
//   shot <id> <file> <width> [view] -> screenshot + what the row offers + console errors
//   mark <id> <prefix> <width>    -> Refunded another way -> confirm dialog -> confirm -> badge
//   again <id>                    -> the same POST from the signed-in page (second press)
import { chromium } from 'playwright-core'
import os from 'node:os'
import fs from 'node:fs'
const EXE = `${os.homedir()}/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const BASE = 'http://localhost:3170'
const EV = process.env.EVID
const STATE = process.env.STATE
const [cmd, ...a] = process.argv.slice(2)
const browser = await chromium.launch({ executablePath: EXE, headless: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const errors = []
async function page(width = 1280) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 1, ...(fs.existsSync(STATE) ? { storageState: STATE } : {}) })
  const p = await ctx.newPage()
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)) })
  p.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`))
  return p
}
async function bookings(p, id, view = 'table') {
  await p.goto(`${BASE}/dashboard/bookings?view=${view}`)
  await p.getByTestId(`booking-deposit-badge-${id}`).first().waitFor({ timeout: 30000 })
  await sleep(1200)
}
async function offers(p, id) {
  const has = async (tid) => (await p.getByTestId(tid).count()) > 0
  const badge = p.getByTestId(`booking-deposit-badge-${id}`).first()
  const failure = p.getByTestId(`booking-row-${id}-deposit-failure`).first()
  return {
    badgeState: await badge.getAttribute('data-state'), badgeText: (await badge.innerText()).trim(),
    failure: (await has(`booking-row-${id}-deposit-failure`)) ? { reason: await failure.getAttribute('data-reason'), text: (await failure.innerText()).trim() } : null,
    retry: await has(`booking-row-${id}-refund-retry`), refundedElsewhere: await has(`booking-row-${id}-refunded-elsewhere`),
  }
}
try {
  if (cmd === 'login') {
    const p = await page()
    await p.goto(`${BASE}/login`)
    await p.locator('#email').fill('walk-admin@example.test')
    await p.locator('#password').fill(fs.readFileSync(process.env.PWFILE, 'utf8').trim())
    await p.locator('button[type=submit]').click()
    await p.waitForURL(/\/dashboard/, { timeout: 30000 })
    await p.context().storageState({ path: STATE })
    console.log(JSON.stringify({ login: 'ok', url: p.url() }))
  } else if (cmd === 'decline') {
    const [id] = a
    const p = await page()
    await bookings(p, id)
    await p.getByTestId(`booking-row-${id}-decline`).first().click()
    await p.getByTestId(`booking-row-${id}-decline-send`).first().click()
    await sleep(6000)
    console.log(JSON.stringify({ declined: id, offers: await offers(p, id), errors }))
  } else if (cmd === 'shot') {
    const [id, file, width = '1280', view = 'table'] = a
    const p = await page(Number(width))
    await bookings(p, id, view)
    await p.getByTestId(`booking-deposit-badge-${id}`).first().scrollIntoViewIfNeeded()
    await p.screenshot({ path: `${EV}/${file}.png`, fullPage: false })
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    console.log(JSON.stringify({ file, width: Number(width), view, offers: await offers(p, id), overflow, errors }))
  } else if (cmd === 'mark') {
    const [id, prefix, width = '1280'] = a
    const p = await page(Number(width))
    await bookings(p, id)
    await p.getByTestId(`booking-row-${id}-refunded-elsewhere`).first().click()
    await p.getByTestId('booking-refunded-elsewhere-dialog').waitFor()
    await sleep(600)
    await p.screenshot({ path: `${EV}/${prefix}-confirm.png` })
    const dialogText = (await p.getByTestId('booking-refunded-elsewhere-dialog').innerText()).replace(/\s+/g, ' ').trim()
    const responses = []
    p.on('response', (r) => { if (r.url().includes('/deposit/refunded-elsewhere')) responses.push(r.status()) })
    await p.getByTestId('booking-refunded-elsewhere-confirm').click()
    await p.locator(`[data-testid="booking-deposit-badge-${id}"][data-state="refunded_elsewhere"]`).first().waitFor({ timeout: 20000 })
    await sleep(800)
    const toast = (await p.getByTestId('booking-toast').count()) ? (await p.getByTestId('booking-toast').innerText()).trim() : null
    await p.screenshot({ path: `${EV}/${prefix}-badge.png` })
    console.log(JSON.stringify({ dialogText, responses, toast, offers: await offers(p, id), errors }))
  } else if (cmd === 'dialog') {
    // opens the confirm step and presses Back (nothing is sent)
    const [id, prefix, width = '1280'] = a
    const p = await page(Number(width))
    const posts = []
    p.on('request', (r) => { if (r.method() === 'POST') posts.push(r.url()) })
    await bookings(p, id)
    await p.getByTestId(`booking-row-${id}-refunded-elsewhere`).first().click()
    await p.getByTestId('booking-refunded-elsewhere-dialog').waitFor()
    await sleep(600)
    await p.screenshot({ path: `${EV}/${prefix}-confirm.png` })
    const dialogText = (await p.getByTestId('booking-refunded-elsewhere-dialog').innerText()).replace(/\s+/g, ' ').trim()
    await p.getByTestId('booking-refunded-elsewhere-back').click()
    await sleep(800)
    console.log(JSON.stringify({ dialogText, closed: (await p.getByTestId('booking-refunded-elsewhere-confirm').count()) === 0, posts, offers: await offers(p, id), errors }))
  } else if (cmd === 'again') {
    const [id] = a
    const p = await page()
    await bookings(p, id)
    const res = await p.evaluate(async (bid) => {
      const r = await fetch(`/api/dashboard/bookings/${bid}/deposit/refunded-elsewhere`, { method: 'POST' })
      return { status: r.status, body: await r.json() }
    }, id)
    console.log(JSON.stringify({ again: res, offers: await offers(p, id), errors }))
  }
} finally {
  await browser.close()
}
