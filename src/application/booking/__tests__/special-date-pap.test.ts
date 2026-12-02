// BOOK-020 (spec AC-1, AC-2, AC-4, AC-5, AC-6; threat R80, R81, R83, R84):
// personal agents (PAP) on a special date. Availability lists only the date's
// seatings, its largest party, dining time and note; create refuses a party
// above the date's largest and a time off the seatings; the diner's code holds
// the deposit of the date's own rule (never a request field); poppy.json and
// openapi.json state the date deposit. Clock: 2026-11-19 10:00 HK; D = Fri 2026-11-27.
import { describe, it, expect, beforeEach } from 'vitest'
import { FakeBookingSender, FakeBookingSettings } from '@/test-utils/fake-booking'
import { FakeRateLimiter } from '@/test-utils/fake-rate-limiter'
import { FakeClock } from '@/test-utils/fake-clock'
import { paymentWorld } from '@/test-utils/payment-world'
import { EMPTY_BOOKING_HOURS, type BookingHours } from '@/domain/value-objects/booking-hours'
import type { BookingConfig } from '@/domain/value-objects/booking-config'
import type { DepositRule } from '@/domain/value-objects/deposit-rule'
import { createAgentBooking, type CreateAgentBookingDeps } from '../create-agent-booking'
import { verifyAgentBooking, type VerifyAgentBookingDeps } from '../verify-agent-booking'
import { availabilityBody, getAgentAvailability } from '../get-agent-availability'
import { agentOpenApiFor, generatePoppyJson } from '../agent-booking-settings'
import { FakeAgentBookingStore, FakeAgentDirectory, scriptedSecrets } from './fake-agent-booking'

const R = 'rest-a'
const PID = 'A'.repeat(32)
const PHONE = '+85291234567'
const D = '2026-11-27'
const NEXT = '2026-11-28'
const dinner = [{ first: '18:00', last: '21:30' }]
const RULE: DepositRule = { enabled: true, mode: 'per_guest', amount: 100, fromPartySize: 2, refundNote: { zh_hk: '', en: 'No refunds.' } }
const HOURS: BookingHours = {
  ...EMPTY_BOOKING_HOURS,
  weekly: { mon: dinner, tue: dinner, wed: dinner, thu: dinner, fri: dinner, sat: dinner, sun: dinner },
  special: [{
    date: D, label: 'Xmas', periods: [{ first: '18:00', last: '21:00' }], seatings: ['18:00', '20:30'], tableMinutes: 120,
    maxPartySize: 6, note: { zh_hk: '套餐 <b>$888</b>', en: 'Set menu only' },
    deposit: { enabled: true, mode: 'per_guest', amount: 200, fromPartySize: 1 },
  }],
}
const CLOCK = { today: '2026-11-19', nowTime: '10:00' }

let clock: FakeClock
let store: FakeAgentBookingStore
let settings: FakeBookingSettings
let directory: FakeAgentDirectory
let pay: ReturnType<typeof paymentWorld>
let createDeps: CreateAgentBookingDeps
let verifyDeps: VerifyAgentBookingDeps
let config: BookingConfig

function world(patch: Partial<BookingConfig> = {}) {
  clock = new FakeClock(new Date('2026-11-19T02:00:00.000Z'))
  pay = paymentWorld(new Date('2026-11-19T02:00:00.000Z'))
  store = new FakeAgentBookingStore()
  store.createdAt = () => clock.now()
  directory = new FakeAgentDirectory()
  settings = new FakeBookingSettings()
  config = directory.add(R, PID, { maxPartySize: 10, bookingHours: structuredClone(HOURS), deposit: RULE, ...patch }, { websiteHost: 'www.cafe-a.hk' })
  settings.configs.set(R, config)
  settings.restaurants.set(R, { name: 'Cafe A', logoUrl: null, whatsappNumber: '+85230001111' })
  createDeps = {
    directory, store, settings, limiter: new FakeRateLimiter(clock), secrets: scriptedSecrets(['K7PX3M', 'Q2W3E4']),
    privacyUrl: 'https://p', now: () => clock.now(), accounts: pay.accounts,
  }
  verifyDeps = {
    store, members: { findMemberId: async () => null }, settings, sender: new FakeBookingSender(),
    sendText: async () => {}, privacyUrl: 'https://p', now: () => clock.now(),
    deposit: { accounts: pay.accounts, start: pay.startDeps, promoter: store.depositPromoter(pay.ledger) },
  }
}

beforeEach(() => world())

const create = (body: Record<string, unknown>) => createAgentBooking(createDeps, { publicId: PID, body, clientIp: '1.1.1.1', idempotencyKey: null })
const verify = () => verifyAgentBooking(verifyDeps, { restaurantId: R, phone: PHONE, text: '確認訂座: K7PX3M', wamid: 'wamid.1' })
const BODY = { date: D, time: '18:00', party_size: 4, name: 'Chan', phone: PHONE }

describe('PAP availability on the special date', () => {
  it('AC-2/AC-5: only the seatings, the date largest party, dining time and note (a string field, as stored)', () => {
    const body = availabilityBody(config, { from: D, days: 2, partySize: 2 }, CLOCK)
    expect(body.dates[0]).toEqual({
      date: D, open: true, times: ['18:00', '20:30'], max_party_size: 6, table_minutes: 120,
      note: { 'zh-HK': '套餐 <b>$888</b>', en: 'Set menu only' },
    })
    expect(body.dates[1]).toEqual({ date: NEXT, open: true, times: expect.arrayContaining(['18:00', '18:30']) })
    expect(body.max_party_size).toBe(10)
  })

  it('AC-4: a party above the date largest party gets no times that date, still times on a normal day', async () => {
    const result = await getAgentAvailability({ directory, limiter: new FakeRateLimiter(clock), now: () => clock.now() }, {
      publicId: PID, clientIp: '1.1.1.1', query: { from: D, days: '2', partySize: '8' },
    })
    if (!result.ok) throw new Error(result.reason)
    expect(result.body.dates[0]).toMatchObject({ date: D, open: false, times: [], max_party_size: 6 })
    expect(result.body.dates[1].open).toBe(true)
  })
})

describe('PAP create + code on the special date', () => {
  it('AC-4: party 8 → party_size too_large; AC-2: 19:00 → outside_hours with seatings suggested', async () => {
    expect(await create({ ...BODY, party_size: 8 })).toMatchObject({ ok: false, errors: { party_size: 'too_large' } })
    const off = await create({ ...BODY, time: '19:00' })
    expect(off).toMatchObject({ ok: false, errors: { time: 'outside_hours' }, suggestedTimes: [{ date: D, time: '18:00' }, { date: D, time: '20:30' }, { date: NEXT, time: '19:00' }] })
  })

  it('R80: a request field naming an amount or rule is refused; nothing is stored', async () => {
    expect(await create({ ...BODY, deposit: { amount: 1 } })).toMatchObject({ ok: false, errors: { deposit: 'unknown_field' } })
    expect(store.rows).toHaveLength(0)
  })

  it('AC-6/R80: the code holds the date rule (HK$200 × 4), not the normal one (HK$100 × 4)', async () => {
    expect((await create(BODY)).ok).toBe(true)
    expect(await verify()).toEqual({ handled: true })
    const [deposit] = [...pay.ledger.deposits.values()]
    expect(deposit.amount).toEqual({ amountMinor: 80000, currency: 'HKD' })
  })

  it('a normal day keeps the normal rule', async () => {
    expect((await create({ ...BODY, date: NEXT, time: '19:00' })).ok).toBe(true)
    await verify()
    expect([...pay.ledger.deposits.values()][0].amount).toEqual({ amountMinor: 40000, currency: 'HKD' })
  })

  it('R81: a deposit already created keeps its amount after the date rule changes', async () => {
    await create(BODY)
    await verify()
    const [before] = [...pay.ledger.deposits.values()]
    config.bookingHours!.special[0].deposit = { enabled: true, mode: 'per_guest', amount: 50, fromPartySize: 1 }
    const after = pay.ledger.deposits.get(before.id)!
    expect(after.amount).toEqual({ amountMinor: 80000, currency: 'HKD' })
    expect(pay.gateway).toBeDefined()
  })

  it('R84: no active account → the date rule is inert (promoted without a deposit)', async () => {
    pay.accounts.set({ restaurantId: R, status: 'restricted', chargesEnabled: false })
    await create(BODY)
    expect(await verify()).toEqual({ handled: true })
    expect(pay.ledger.deposits.size).toBe(0)
    expect(store.rows[0].status).toBe('pending')
  })
})

describe('poppy.json and openapi.json state the date deposit', () => {
  const deps = () => ({
    getConfig: async () => config, changeConfig: async () => config, settings, secrets: { publicId: () => PID },
    appUrl: 'https://app.example', accounts: pay.accounts, now: () => clock.now(),
  })

  it('a date-only deposit (normal rule off) is documented with its date', async () => {
    world({ deposit: { ...RULE, enabled: false } })
    const result = await generatePoppyJson(deps(), R)
    if (!result.ok) throw new Error(result.reason)
    expect(result.document.apis[0].description).toContain(`Only on these dates. On ${D}: Deposit HK$200 per guest`)
  })

  it('openapi: both rules, and the party maximum is the widest date bound', async () => {
    const doc = await agentOpenApiFor({ settings, appUrl: 'https://app.example', privacyUrl: 'https://p', now: () => clock.now(), accounts: pay.accounts }, {
      restaurantId: R, publicId: PID, maxPartySize: 4, bookingHours: HOURS, deposit: RULE,
    })
    expect(doc.info.description).toContain(`Deposit: Deposit HK$100 per guest for 2 or more. No refunds.. On ${D}: Deposit HK$200 per guest`)
    expect(doc.paths['/bookings'].post.requestBody.content['application/json'].schema.properties.party_size.maximum).toBe(6)
    // Review F3: the booking rules state the normal largest party, not the date's.
    expect(JSON.stringify(doc)).toContain('days ahead, up to 4 people.')
    expect(JSON.stringify(doc)).not.toContain('days ahead, up to 6 people.')
    expect(doc.components.schemas.Availability?.properties.dates.items.properties.note).toBeDefined()
  })

  it('R84: no active account → no deposit in the documents at all', async () => {
    pay.accounts.set({ restaurantId: R, status: 'restricted', chargesEnabled: false })
    const result = await generatePoppyJson(deps(), R)
    if (!result.ok) throw new Error(result.reason)
    expect(result.document.apis[0].description).not.toContain('deposit')
  })
})
