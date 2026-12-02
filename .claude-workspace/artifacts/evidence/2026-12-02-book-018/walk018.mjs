// BOOK-018 walk driver (Playwright, cached Chromium), local app on :3180.
//   login                              -> saves the signed-in state
//   create <phone> <name> <date> <time> -> staff booking with deposit (POST from the signed-in page)
//   pay <checkoutUrl> <card>           -> pays a Stripe Checkout page in test mode
//   shot <file> <width> [locale] [view] -> Bookings page; notice + list state; screenshot; console errors
//   open <prefix> <width> [locale]     -> open the list, screenshot it, and the row details
//   close <depositId> <prefix> <width> [locale] -> row -> confirm -> Mark as refunded; toast; screenshots
import { chromium } from 'playwright-core'
import os from 'node:os'
import fs from 'node:fs'
const EXE = `${os.homedir()}/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const BASE = 'http://localhost:3180'
const EV = process.env.EVID
const STATE = process.env.STATE
const [cmd, ...a] = process.argv.slice(2)
const browser = await chromium.launch({ executablePath: EXE, headless: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const errors = []
async function page(width = 1280, locale = null) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 1, ...(fs.existsSync(STATE) ? { storageState: STATE } : {}) })
  if (locale) await ctx.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: BASE }])
  const p = await ctx.newPage()
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)) })
  p.on('pageerror', (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`))
  return p
}
async function bookings(p, view = 'table') {
  await p.goto(`${BASE}/dashboard/bookings?view=${view}`)
  await p.waitForLoadState('networkidle')
  await sleep(1500)
}
async function overflow(p) {
  return p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}
try {
  if (cmd === 'login') {
    const p = await page()
    await p.goto(`${BASE}/login`)
    await p.locator('#email').fill('walk-admin@example.test')
    await p.locator('#password').fill(fs.readFileSync(process.env.PWFILE, 'utf8').trim())
    await pay.locator('button', { hasText: /^Pay$/ }).last().click()
    await p.waitForURL(/\/dashboard/, { timeout: 60000 })
    await p.context().storageState({ path: STATE })
    console.log(JSON.stringify({ login: 'ok', url: p.url() }))
  } else if (cmd === 'create') {
    const [phone, name, date, time] = a
    const p = await page()
    await p.goto(`${BASE}/dashboard/bookings`)
    const res = await p.evaluate(async (body) => {
      const r = await fetch('/api/dashboard/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      return { status: r.status, json: await r.json().catch(() => null) }
    }, { phone, name, partySize: 2, date, time, notes: null, notify: false, override: true, requireDeposit: true })
    console.log(JSON.stringify({ status: res.status, booking: res.json?.booking?.id, bookingStatus: res.json?.booking?.status, deposit: res.json?.booking?.deposit?.status, hasPaymentUrl: !!res.json?.paymentUrl, error: res.json?.error }))
  } else if (cmd === 'pay') {
    const [url, card] = a
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const p = await ctx.newPage()
    await p.goto(url)
    const pay = p.frameLocator('iframe[src*="elements-inner-habanero"]').first()
    const cur = p.frameLocator('iframe[src*="elements-inner-currency"]').first()
    await pay.locator('#payment-numberInput').waitFor({ timeout: 60000 })
    await cur.locator('label', { hasText: 'HK$200.00' }).first().click()
    await sleep(2500)
    await pay.locator('#linkAuthentication-emailInput').fill('walk-diner@example.test')
    await pay.locator('#payment-numberInput').fill(card)
    await pay.locator('#payment-expiryInput').fill('12 / 34')
    await pay.locator('#payment-cvcInput').fill('123')
    await pay.locator('#payment-nameInput').fill('Walk Diner')
    await pay.locator('#payment-countryInput').selectOption('HK').catch(() => {})
    await sleep(1000)
    await p.screenshot({ path: `${EV}/walk018-checkout-filled.png` })
    await pay.locator('button', { hasText: /^Pay$/ }).last().click()
    await p.waitForURL((u) => !u.toString().includes('checkout.stripe.com'), { timeout: 90000 }).catch(() => {})
    await sleep(3000)
    await p.screenshot({ path: `${EV}/walk018-checkout-after.png` })
    console.log(JSON.stringify({ paid: true, landed: p.url().replace(/token=[^&]+/, 'token=…') }))
  } else if (cmd === 'shot') {
    const [file, width = '1280', locale = 'zh-HK', view = 'table'] = a
    const p = await page(Number(width), locale)
    await bookings(p, view)
    const notice = p.getByTestId('bookings-hand-refund-notice')
    const has = (await notice.count()) > 0
    await p.screenshot({ path: `${EV}/${file}`, fullPage: false })
    console.log(JSON.stringify({ file, width, locale, view, notice: has ? { count: await notice.getAttribute('data-count'), text: (await notice.innerText()).trim() } : null, overflow: await overflow(p), errors }))
  } else if (cmd === 'open') {
    const [prefix, width = '1280', locale = 'zh-HK'] = a
    const p = await page(Number(width), locale)
    await bookings(p)
    await p.getByTestId('bookings-hand-refund-open').click()
    const list = p.getByTestId('bookings-hand-refund-list')
    await list.waitFor()
    await sleep(600)
    const rows = await list.locator('li[data-testid^="bookings-hand-refund-row-"]').evaluateAll((els) => els.map((e) => ({ testid: e.dataset.testid, text: e.innerText.replace(/\s+/g, ' ').trim() })))
    await p.screenshot({ path: `${EV}/${prefix}-list.png` })
    console.log(JSON.stringify({ prefix, width, locale, rows, overflow: await overflow(p), errors }))
  } else if (cmd === 'close') {
    const [depositId, prefix, width = '1280', locale = 'en'] = a
    const p = await page(Number(width), locale)
    await bookings(p)
    await p.getByTestId('bookings-hand-refund-open').click()
    await p.getByTestId(`bookings-hand-refund-row-${depositId}-refunded-elsewhere`).click()
    await p.getByTestId('bookings-hand-refund-confirm').waitFor()
    await sleep(400)
    await p.screenshot({ path: `${EV}/${prefix}-confirm.png` })
    const confirmText = (await p.getByTestId('bookings-hand-refund-list').innerText()).replace(/\s+/g, ' ').trim()
    const resp = p.waitForResponse((r) => r.url().includes('/deposit/refunded-elsewhere'))
    await p.getByTestId('bookings-hand-refund-confirm').click()
    const r = await resp
    const status = p.getByTestId('bookings-hand-refund-status')
    await status.waitFor()
    const toastInfo = { kind: await status.getAttribute('data-kind'), text: (await status.innerText()).trim() }
    await sleep(1500)
    await p.screenshot({ path: `${EV}/${prefix}-after.png` })
    const rowLeft = await p.getByTestId(`bookings-hand-refund-row-${depositId}`).count()
    const noticeLeft = await p.getByTestId('bookings-hand-refund-notice').count()
    console.log(JSON.stringify({ prefix, confirmText, post: { status: r.status(), body: await r.json().catch(() => null) }, status: toastInfo, rowLeft, noticeLeft, errors }))
  } else if (cmd === 'conflict') {
    // Someone else closes the deposit while this list is open: the press answers 409, "Already closed", row gone.
    const [depositId, bookingId, prefix, width = '1280', locale = 'en'] = a
    const p = await page(Number(width), locale)
    await bookings(p)
    await p.getByTestId('bookings-hand-refund-open').click()
    await p.getByTestId(`bookings-hand-refund-row-${depositId}-refunded-elsewhere`).click()
    await p.getByTestId('bookings-hand-refund-confirm').waitFor()
    const other = await p.evaluate(async (id) => (await fetch(`/api/dashboard/bookings/${id}/deposit/refunded-elsewhere`, { method: 'POST' })).status, bookingId)
    const resp = p.waitForResponse((r) => r.url().includes('/deposit/refunded-elsewhere'))
    await p.getByTestId('bookings-hand-refund-confirm').click()
    const r = await resp
    const status = p.getByTestId('bookings-hand-refund-status')
    await status.waitFor()
    await sleep(1500)
    await p.screenshot({ path: `${EV}/${prefix}-after.png` })
    console.log(JSON.stringify({ prefix, otherPress: other, post: { status: r.status(), body: await r.json().catch(() => null) }, status: { kind: await status.getAttribute('data-kind'), text: (await status.innerText()).trim() }, rowLeft: await p.getByTestId(`bookings-hand-refund-row-${depositId}`).count(), noticeLeft: await p.getByTestId('bookings-hand-refund-notice').count(), errors }))
  }
} finally {
  await browser.close()
}
