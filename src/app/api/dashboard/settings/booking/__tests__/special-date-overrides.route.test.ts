// BOOK-020 (spec AC-1, AC-2, AC-6, UI Feedback States; threat R82, R83, R84
// with BOOK-014 R52): a special date's own settings ride in the booking
// settings PUT. Each invalid case is a 400 with the field's error under
// `bookingHours.special.<date>.<field>` and nothing is stored; a valid one
// round-trips. A date deposit is switched on only onto an active account.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
// BOOK-021: the DEPOSITS_ENABLED switch (on unless a case turns it off).
const depositsSwitch = vi.hoisted(() => ({ on: true }))
vi.mock('@/infrastructure/config/deposits-switch', () => ({
  depositsEnabledFor: () => depositsSwitch.on,
  depositsEnabledAnywhere: () => depositsSwitch.on,
}))
vi.mock('@/infrastructure/supabase/repositories/booking-config-repository')
vi.mock('@/infrastructure/supabase/repositories/merchant-payment-account-repository')
vi.mock('@/application/booking/booking-template-deps', () => ({
  bookingTemplateOverviewFor: vi.fn(),
  bookingTemplateStatusesFor: vi.fn().mockResolvedValue(null),
  provisionBookingTemplatesFor: vi.fn().mockResolvedValue(null),
}))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { getBookingConfig, saveBookingSettings } from '@/infrastructure/supabase/repositories/booking-config-repository'
import { findPaymentAccountForRestaurant } from '@/infrastructure/supabase/repositories/merchant-payment-account-repository'
import { DEFAULT_BOOKING_CONFIG, type BookingConfig } from '@/domain/value-objects/booking-config'
import { EMPTY_BOOKING_HOURS, resolveBookingHours } from '@/domain/value-objects/booking-hours'
import type { MerchantPaymentAccount } from '@/domain/entities/merchant-payment-account'
import { PUT } from '../route'

const RID = 'rest-1'
const XMAS = '2099-12-24'
const ACTIVE: MerchantPaymentAccount = {
  id: 'acc-1', restaurantId: RID, providerCode: 'stripe', providerAccountId: 'acct_1', status: 'active', chargesEnabled: true, currency: 'HKD', restrictionReason: null,
}
const dinner = [{ first: '18:00', last: '21:30' }]
const stored = (): BookingConfig => ({ ...structuredClone(DEFAULT_BOOKING_CONFIG), mode: 'simple' })

const OVERRIDES = {
  seatings: ['20:30', '18:00'], tableMinutes: 120, limits: { perSlot: 6, perMeal: null }, maxPartySize: 6,
  note: { zh_hk: '聖誕套餐 <script>alert(1)</script>', en: 'Set menu https://x.example' },
  deposit: { enabled: true, mode: 'per_guest', amount: 200, fromPartySize: 1 },
}

function hours(special: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    ...EMPTY_BOOKING_HOURS,
    weekly: { ...EMPTY_BOOKING_HOURS.weekly, thu: dinner },
    limits: { perSlot: 20, perMeal: 40 },
    special: [{ date: XMAS, label: '聖誕', periods: [{ first: '18:00', last: '21:00' }], ...special }],
    ...extra,
  }
}

const req = (bookingHours: unknown) =>
  new NextRequest('http://localhost/api/dashboard/settings/booking', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'simple', bookingHours }),
  })

beforeEach(() => {
  vi.clearAllMocks()
  depositsSwitch.on = true
  vi.mocked(getTenantContext).mockResolvedValue({ userId: 'u-1', restaurantId: RID, role: 'admin', tenantStatus: 'active' })
  vi.mocked(getBookingConfig).mockResolvedValue(stored())
  vi.mocked(saveBookingSettings).mockResolvedValue()
  vi.mocked(findPaymentAccountForRestaurant).mockResolvedValue(ACTIVE)
})

const savedSpecial = () => (vi.mocked(saveBookingSettings).mock.calls[0][1] as BookingConfig).bookingHours!.special[0]

describe('R82/R83: a valid date round-trips', () => {
  it('200; seatings sorted, every override stored, the note kept as plain text; resolves back the same', async () => {
    const res = await PUT(req(hours(OVERRIDES)))
    expect(res.status).toBe(200)
    const saved = savedSpecial()
    expect(saved).toEqual({
      date: XMAS, label: '聖誕', periods: [{ first: '18:00', last: '21:00' }],
      seatings: ['18:00', '20:30'], tableMinutes: 120, limits: { perSlot: 6, perMeal: null }, maxPartySize: 6,
      note: OVERRIDES.note, deposit: OVERRIDES.deposit,
    })
    const config = vi.mocked(saveBookingSettings).mock.calls[0][1] as BookingConfig
    expect(resolveBookingHours(JSON.parse(JSON.stringify(config.bookingHours)))!.special[0]).toEqual(saved)
  })

  it('blank fields (absent, null, empty) store nothing: the date uses the normal settings', async () => {
    const res = await PUT(req(hours({ seatings: [], tableMinutes: null, limits: { perSlot: '', perMeal: null }, maxPartySize: '', note: { zh_hk: '', en: '' }, deposit: null })))
    expect(res.status).toBe(200)
    expect(savedSpecial()).toEqual({ date: XMAS, label: '聖誕', periods: [{ first: '18:00', last: '21:00' }] })
  })

  it('a closed date drops its overrides', async () => {
    const res = await PUT(req(hours({ periods: [], ...OVERRIDES })))
    expect(res.status).toBe(200)
    expect(savedSpecial()).toEqual({ date: XMAS, label: '聖誕', periods: [] })
  })

  it('control characters are stripped from the note (line breaks kept)', async () => {
    await PUT(req(hours({ note: { zh_hk: 'a\u0000b\r\nc\u001b', en: '' } })))
    expect(savedSpecial().note).toEqual({ zh_hk: 'ab\nc', en: '' })
  })
})

describe('R82: each invalid case → 400 with the field error, nothing stored', () => {
  const key = (field: string) => `bookingHours.special.${XMAS}.${field}`
  it.each([
    ['seating outside the periods', { seatings: ['18:00', '21:30'] }, 'seatings', 'outside_periods'],
    ['seating not a time', { seatings: ['7pm'] }, 'seatings', 'invalid_time'],
    ['dining time not an option', { tableMinutes: 45 }, 'tableMinutes', 'invalid'],
    ['limit out of range', { limits: { perSlot: 1000 } }, 'limits.perSlot', 'invalid'],
    ['limit zero', { limits: { perMeal: 0 } }, 'limits.perMeal', 'invalid'],
    ['per-slot above the date per-meal', { limits: { perSlot: 10, perMeal: 8 } }, 'limits.perSlot', 'above_meal'],
    ['date per-slot above the normal per-meal', { limits: { perSlot: 41 } }, 'limits.perSlot', 'above_meal'],
    ['date per-meal below the normal per-slot (review F8: on the field the date set)', { limits: { perMeal: 15 } }, 'limits.perMeal', 'above_meal'],
    ['largest party out of range', { maxPartySize: 101 }, 'maxPartySize', 'invalid_party_size'],
    ['note over 500 characters', { note: { zh_hk: '字'.repeat(501), en: '' } }, 'note.zh_hk', 'too_long'],
    ['note not text', { note: { en: 5 } }, 'note.en', 'invalid'],
    ['deposit below the minimum', { deposit: { enabled: true, mode: 'per_guest', amount: 3, fromPartySize: 1 } }, 'deposit.amount', 'invalid'],
    ['deposit above the cap', { deposit: { enabled: true, mode: 'per_booking', amount: 10_001, fromPartySize: 1 } }, 'deposit.amount', 'invalid'],
    ['deposit party size out of range', { deposit: { enabled: true, mode: 'per_guest', amount: 200, fromPartySize: 0 } }, 'deposit.fromPartySize', 'invalid'],
    ['deposit with an extra field', { deposit: { enabled: true, mode: 'per_guest', amount: 200, fromPartySize: 1, refundNote: 'x' } }, 'deposit', 'unknown_field:refundNote'],
  ] as const)('%s', async (_label, special, field, code) => {
    const res = await PUT(req(hours(special)))
    expect(res.status).toBe(400)
    expect((await res.json()).fields).toMatchObject({ [key(field)]: code })
    expect(saveBookingSettings).not.toHaveBeenCalled()
  })
})

describe('R52/R84: a date deposit needs an active account to be switched on', () => {
  it('no active account → 409, nothing saved', async () => {
    vi.mocked(findPaymentAccountForRestaurant).mockResolvedValue({ ...ACTIVE, status: 'restricted', chargesEnabled: false })
    const res = await PUT(req(hours({ deposit: OVERRIDES.deposit })))
    expect(res.status).toBe(409)
    expect(saveBookingSettings).not.toHaveBeenCalled()
  })

  it('a date deposit already stored stays savable after the account went inactive (inert, not blocking)', async () => {
    const before = stored()
    before.bookingHours = resolveBookingHours(hours({ deposit: OVERRIDES.deposit }))
    vi.mocked(getBookingConfig).mockResolvedValue(before)
    vi.mocked(findPaymentAccountForRestaurant).mockResolvedValue(null)
    expect((await PUT(req(hours({ deposit: OVERRIDES.deposit, label: 'Xmas' })))).status).toBe(200)
  })
})

describe('BOOK-021 × BOOK-020 (R79): DEPOSITS_ENABLED leaves the restaurant off', () => {
  beforeEach(() => {
    depositsSwitch.on = false
  })

  it('a date deposit sent in the PUT is not stored; the stored date rule is kept and the response shows none', async () => {
    const before = stored()
    before.bookingHours = resolveBookingHours(hours({ deposit: OVERRIDES.deposit }))
    vi.mocked(getBookingConfig).mockResolvedValue(before)
    const res = await PUT(req(hours({ deposit: { enabled: true, mode: 'per_booking', amount: 999, fromPartySize: 1 }, label: 'Xmas' })))
    expect(res.status).toBe(200)
    expect(savedSpecial()).toMatchObject({ label: 'Xmas', deposit: OVERRIDES.deposit })
    const body = (await res.json()) as { config: BookingConfig }
    expect(body.config.bookingHours!.special[0]).not.toHaveProperty('deposit')
  })

  it('a new date deposit never reaches the store and never asks for an account (no 409)', async () => {
    vi.mocked(findPaymentAccountForRestaurant).mockResolvedValue(null)
    const res = await PUT(req(hours({ deposit: OVERRIDES.deposit })))
    expect(res.status).toBe(200)
    expect(savedSpecial()).not.toHaveProperty('deposit')
  })
})
