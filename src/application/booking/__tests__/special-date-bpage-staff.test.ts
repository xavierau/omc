// BOOK-020 (spec AC-1, AC-2, AC-4, AC-6; threat R80, R81, R84): the booking
// page (/b) and staff create on a special date. /b: the page view carries the
// date's settings, the deposit plan is per date, the submit charges the date's
// own rule (no client amount), refuses a party above the date's largest and a
// time off the seatings. Staff: the date's deposit is the default and the
// date's largest party is a rule staff may override.
// Clock: Tue 2026-12-01 10:00 HK; XMAS = Thu 2026-12-24.
import { describe, it, expect, beforeEach } from 'vitest'
import { submitBookingRequest, type SubmitBookingDeps } from '../submit-booking-request'
import { resolveBookingLink } from '../resolve-booking-link'
import { createStaffBooking } from '../create-staff-booking'
import type { StaffBookingDeps } from '../staff-booking-shared'
import { bookingPageDepositPlan } from '@/application/payments/booking-page-deposit'
import { FakeBookingRequests, FakeBookingSender, FakeBookingSettings, FakeBookingTokens } from '@/test-utils/fake-booking'
import { FakeStaffBookings } from '@/test-utils/fake-staff-booking'
import { FakeRateLimiter } from '@/test-utils/fake-rate-limiter'
import { FakeClock } from '@/test-utils/fake-clock'
import { PER_GUEST_100, RESTAURANT, paymentWorld } from '@/test-utils/payment-world'
import { FakeBookingRoom } from './fake-booking-room'
import { EMPTY_BOOKING_HOURS, type BookingHours } from '@/domain/value-objects/booking-hours'
import type { BookingConfig } from '@/domain/value-objects/booking-config'
import { parseE164Phone } from '@/infrastructure/phone/e164-parser'
import { isPhoneNormalizeError } from '@/domain/ports/phone-normalizer'

const PHONE = '+85291234567'
const TOKEN = 'A'.repeat(43)
const NOW = new Date('2026-12-01T02:00:00.000Z')
const XMAS = '2026-12-24'
const NORMAL = '2026-12-23'
const dinner = [{ first: '18:00', last: '21:30' }]
const HOURS: BookingHours = {
  ...EMPTY_BOOKING_HOURS,
  weekly: { mon: dinner, tue: dinner, wed: dinner, thu: dinner, fri: dinner, sat: dinner, sun: dinner },
  limits: { perSlot: 20, perMeal: null },
  special: [{
    date: XMAS, label: '聖誕', periods: [{ first: '18:00', last: '21:00' }], seatings: ['18:00', '20:30'], tableMinutes: 120,
    limits: { perSlot: 6, perMeal: null }, maxPartySize: 6, note: { zh_hk: '<script>x</script>', en: 'https://evil.example' },
    deposit: { enabled: true, mode: 'per_guest', amount: 200, fromPartySize: 1 },
  }],
}
const BASE: Partial<BookingConfig> = { mode: 'simple', maxPartySize: 10, deposit: PER_GUEST_100, bookingHours: HOURS }

let w: ReturnType<typeof paymentWorld>
let tokens: FakeBookingTokens
let requests: FakeBookingRequests
let settings: FakeBookingSettings
let deps: SubmitBookingDeps

beforeEach(() => {
  w = paymentWorld(NOW)
  tokens = new FakeBookingTokens()
  tokens.add({ token: TOKEN, restaurantId: RESTAURANT, phone: PHONE, expiresAt: '2026-12-02T02:00:00.000Z' })
  requests = new FakeBookingRequests()
  settings = new FakeBookingSettings()
  settings.setConfig(RESTAURANT, structuredClone(BASE))
  settings.restaurants.set(RESTAURANT, { name: 'Café A', logoUrl: null, whatsappNumber: '+85220000001' })
  const clock = new FakeClock(NOW)
  deps = {
    tokens, requests, settings, sender: new FakeBookingSender(), limiter: new FakeRateLimiter(clock), now: () => clock.now(),
    members: { findMemberId: async () => null },
    deposit: { accounts: w.accounts, writer: w.ledger, start: w.startDeps },
  }
})

const submit = (body: Record<string, unknown>) => submitBookingRequest(deps, { token: TOKEN, body, clientIp: '203.0.113.7' })
const BODY = { date: XMAS, time: '18:00', partySize: 4, name: 'Chan Tai Man' }

describe('/b submit on the special date', () => {
  it('AC-6/R80: the date rule decides the deposit (HK$200 × 4), the Checkout session carries it', async () => {
    const result = await submit(BODY)
    expect(result).toMatchObject({ ok: true, redirect: expect.stringContaining('/p/') })
    const [deposit] = [...w.ledger.deposits.values()]
    expect(deposit.amount).toEqual({ amountMinor: 80000, currency: 'HKD' })
    expect([...w.gateway.sessions.values()][0].amount).toEqual({ amountMinor: 80000, currency: 'HKD' })
  })

  it('a normal day keeps the normal rule (HK$100 × 4)', async () => {
    await submit({ ...BODY, date: NORMAL, time: '19:00' })
    expect([...w.ledger.deposits.values()][0].amount).toEqual({ amountMinor: 40000, currency: 'HKD' })
  })

  it('R80: a forged amount or rule in the body is refused; nothing stored, nothing charged', async () => {
    for (const forged of [{ amount: 1 }, { deposit: { amount: 1 } }, { depositRule: 'off' }]) {
      const result = await submit({ ...BODY, ...forged })
      expect(result).toMatchObject({ ok: false, reason: 'invalid' })
    }
    expect(w.ledger.deposits.size).toBe(0)
    expect(w.ledger.bookings.size).toBe(0)
  })

  it('AC-4: party 7 on the date → too_large (normal max is 10); AC-2: 19:00 → outside_hours', async () => {
    expect(await submit({ ...BODY, partySize: 7 })).toMatchObject({ ok: false, reason: 'invalid', errors: { partySize: 'too_large' } })
    expect(await submit({ ...BODY, time: '19:00' })).toMatchObject({ ok: false, reason: 'invalid', errors: { time: 'outside_hours' } })
    expect((await submit({ ...BODY, date: NORMAL, time: '19:00', partySize: 7 })).ok).toBe(true)
  })

  it('R81: a deposit already created keeps its amount and session when the date rule changes or the date is deleted', async () => {
    await submit(BODY)
    const [deposit] = [...w.ledger.deposits.values()]
    const session = [...w.gateway.sessions.values()][0]
    settings.setConfig(RESTAURANT, { ...structuredClone(BASE), bookingHours: { ...HOURS, special: [] } })
    expect(w.ledger.deposits.get(deposit.id)!.amount).toEqual({ amountMinor: 80000, currency: 'HKD' })
    expect(w.gateway.sessions.get(session.id)!.amount).toEqual({ amountMinor: 80000, currency: 'HKD' })
  })

  it('R84: no active account → the date rule is inert (booked without a deposit)', async () => {
    w.accounts.set({ restaurantId: RESTAURANT, status: 'restricted', chargesEnabled: false })
    expect(await submit(BODY)).toMatchObject({ ok: true, delivered: true })
    expect(w.ledger.deposits.size).toBe(0)
  })
})

describe('/b page data', () => {
  it('AC-6: the deposit plan is per date (the date plan beside the normal one)', async () => {
    const plans = await bookingPageDepositPlan({ tokens, settings, accounts: w.accounts, now: () => NOW }, TOKEN)
    expect(plans?.normal).toMatchObject({ amount: 100, mode: 'per_guest', fromPartySize: 1 })
    expect(plans?.dates[XMAS]).toMatchObject({ amount: 200, mode: 'per_guest', fromPartySize: 1, currency: 'HKD' })
  })

  it('R84: no active account → no plan for any date', async () => {
    w.accounts.set({ restaurantId: RESTAURANT, status: 'restricted', chargesEnabled: false })
    expect(await bookingPageDepositPlan({ tokens, settings, accounts: w.accounts, now: () => NOW }, TOKEN)).toBeNull()
  })

  it('the page view carries the date settings the page renders from (shared settingsOn on the client)', async () => {
    const view = await resolveBookingLink({ tokens, settings, now: () => NOW }, TOKEN)
    if (view.kind !== 'form' || !view.schedule) throw new Error('no schedule')
    expect(view.schedule.hours.special[0]).toMatchObject({ seatings: ['18:00', '20:30'], maxPartySize: 6, note: HOURS.special[0].note })
  })
})

describe('staff create on the special date', () => {
  let fake: FakeStaffBookings
  let staff: StaffBookingDeps
  const form = { phone: '9123 4567', name: 'Chan', partySize: 4, date: XMAS, time: '18:00', notes: null }

  beforeEach(() => {
    fake = new FakeStaffBookings(w.ledger)
    const config = { ...(settings.configs.get(RESTAURANT) as BookingConfig) }
    staff = {
      store: fake,
      settings: { getConfig: async () => config, getRestaurant: async () => ({ name: 'Café A', logoUrl: null, whatsappNumber: null }), getCampaignBookingUrl: async () => null },
      room: new FakeBookingRoom(() => fake.rows),
      members: { findMemberId: async () => null },
      sender: { send: async () => ({ delivered: true, via: 'template' }) },
      normalizePhone: (raw) => {
        const p = parseE164Phone(raw)
        return isPhoneNormalizeError(p) ? null : p.value
      },
      recordMessage: async () => {},
      now: () => NOW,
      deposit: { accounts: w.accounts, start: w.startDeps },
    }
  })

  it('AC-6/R80: the date deposit is the default (HK$200 × 4)', async () => {
    const result = await createStaffBooking(staff, { restaurantId: RESTAURANT, userId: 'u-1', body: form })
    expect(result).toMatchObject({ ok: true, booking: { status: 'awaiting_deposit', deposit: { amount: { amountMinor: 80000, currency: 'HKD' } } } })
  })

  it('AC-4: a party above the date largest is a rule staff may book anyway; the hard cap is the widest party', async () => {
    const big = { ...form, partySize: 8 }
    expect(await createStaffBooking(staff, { restaurantId: RESTAURANT, userId: 'u-1', body: big })).toMatchObject({
      ok: false, reason: 'rules', rules: expect.arrayContaining([{ code: 'party_too_large', limit: 6 }]),
    })
    const anyway = await createStaffBooking(staff, { restaurantId: RESTAURANT, userId: 'u-1', body: { ...big, override: true, requireDeposit: false } })
    expect(anyway.ok).toBe(true)
    expect(await createStaffBooking(staff, { restaurantId: RESTAURANT, userId: 'u-1', body: { ...form, partySize: 11 } })).toMatchObject({
      ok: false, reason: 'invalid', errors: { partySize: 'above_max' },
    })
  })
})
