// BOOK-020 AC-1..AC-4 (domain): one resolver for a date's settings. A special
// date that is open may override seatings, dining time, limits, largest party,
// note and deposit rule; each blank field is the normal setting; a closed date
// and a normal day get the normal settings; the room rules, the slot grid,
// the calendar capacity and the staff rules all read the date's settings.
// Clock: Wed 2026-12-02 10:00 HK. XMAS = 2026-12-24 (Thu), NORMAL = 2026-12-23.
import { describe, it, expect } from 'vitest'
import { EMPTY_BOOKING_HOURS, hoursOn, resolveBookingHours, type BookingHours, type SpecialBookingDate } from '@/domain/value-objects/booking-hours'
import { DEPOSIT_RULE_OFF, type DepositRule } from '@/domain/value-objects/deposit-rule'
import { depositRuleOn, maxPartySizeOn, settingsOn, widestPartyMax, datedDepositRules } from '../special-date-settings'
import { checkSlot, slotsFor, suggestTimes } from '../booking-hours'
import { availableTimes, fitsFor, roomCheckFor, roomFor, type RoomState } from '../booking-room'
import { capacityBadge, capacityDay } from '../booking-capacity'
import { brokenRules } from '../staff-booking-rules'
import { summarize } from '../booking-hours-summary'
import { overLimitFor } from '@/application/booking/booking-over-limit'
import { DEFAULT_BOOKING_CONFIG } from '@/domain/value-objects/booking-config'
import type { BookingRequest } from '@/domain/entities/booking-request'

const CLOCK = { today: '2026-12-02', nowTime: '10:00' }
const XMAS = '2026-12-24'
const NORMAL = '2026-12-23'
const dinner = [{ label: '晚市', first: '18:00', last: '21:30' }]
const RULE: DepositRule = { enabled: true, mode: 'per_guest', amount: 100, fromPartySize: 2, refundNote: { zh_hk: '不設退款', en: 'No refunds' } }

const XMAS_DATE: SpecialBookingDate = {
  date: XMAS, label: '聖誕', periods: [{ first: '18:00', last: '21:00' }],
  seatings: ['18:00', '20:30'], tableMinutes: 120, limits: { perSlot: 6, perMeal: null }, maxPartySize: 6,
  note: { zh_hk: '聖誕套餐 $888/位', en: 'Christmas set $888 per guest' },
  deposit: { enabled: true, mode: 'per_guest', amount: 200, fromPartySize: 1 },
}

const HOURS: BookingHours = {
  ...EMPTY_BOOKING_HOURS,
  weekly: { mon: dinner, tue: dinner, wed: dinner, thu: dinner, fri: dinner, sat: dinner, sun: dinner },
  intervalMinutes: 30,
  aheadDays: 30,
  tableMinutes: null,
  limits: { perSlot: 20, perMeal: 40 },
  special: [XMAS_DATE, { date: '2026-12-25', periods: [] }],
}
const CONFIG = { bookingHours: HOURS, maxPartySize: 10, deposit: RULE }

describe('AC-1 settingsOn: set → override, blank → normal', () => {
  it('every override applies on the open special date', () => {
    const s = settingsOn(CONFIG, XMAS)
    expect(s.special?.date).toBe(XMAS)
    expect(s.seatings).toEqual(['18:00', '20:30'])
    expect(s.tableMinutes).toBe(120)
    expect(s.limits).toEqual({ perSlot: 6, perMeal: 40 })
    expect(s.maxPartySize).toBe(6)
    expect(s.note).toEqual(XMAS_DATE.note)
    expect(s.deposit).toEqual({ ...RULE, mode: 'per_guest', amount: 200, fromPartySize: 1, enabled: true })
    expect(s.deposit.refundNote).toEqual(RULE.refundNote)
  })

  it('each field left blank is the normal setting', () => {
    const blank: SpecialBookingDate = { date: XMAS, periods: [{ first: '18:00', last: '21:00' }] }
    const s = settingsOn({ ...CONFIG, bookingHours: { ...HOURS, special: [blank] } }, XMAS)
    expect(s.special?.date).toBe(XMAS)
    expect(s.seatings).toBeNull()
    expect(s.tableMinutes).toBeNull()
    expect(s.limits).toEqual({ perSlot: 20, perMeal: 40 })
    expect(s.maxPartySize).toBe(10)
    expect(s.note).toBeNull()
    expect(s.deposit).toBe(RULE)
  })

  it('a blank limit keeps the normal one beside a set one', () => {
    const one = { ...XMAS_DATE, limits: { perSlot: null, perMeal: 12 } }
    expect(settingsOn({ ...CONFIG, bookingHours: { ...HOURS, special: [one] } }, XMAS).limits).toEqual({ perSlot: 20, perMeal: 12 })
  })

  it('a normal day and a closed special date get the normal settings', () => {
    for (const date of [NORMAL, '2026-12-25']) {
      const s = settingsOn(CONFIG, date)
      expect(s.special).toBeNull()
      expect(s.maxPartySize).toBe(10)
      expect(s.deposit).toBe(RULE)
      expect(s.note).toBeNull()
      expect(s.limits).toEqual({ perSlot: 20, perMeal: 40 })
    }
  })

  it('a closed date stored with overrides keeps none (resolve drops them)', () => {
    const stored = resolveBookingHours({ ...HOURS, special: [{ ...XMAS_DATE, periods: [] }] })!
    expect(stored.special[0]).toEqual({ date: XMAS, label: '聖誕', periods: [] })
    expect(settingsOn({ ...CONFIG, bookingHours: stored }, XMAS).maxPartySize).toBe(10)
  })

  it('schedule switch off: special dates bind nothing, the normal settings apply', () => {
    const off = { ...CONFIG, bookingHours: { ...HOURS, scheduleEnabled: false } }
    expect(settingsOn(off, XMAS).maxPartySize).toBe(10)
    expect(depositRuleOn(off, XMAS)).toBe(RULE)
    expect(settingsOn(off, XMAS).note).toBeNull()
  })

  it('helpers: date deposit, largest party, note text, widest party, dated rules', () => {
    expect(depositRuleOn(CONFIG, XMAS).amount).toBe(200)
    expect(depositRuleOn({ ...CONFIG, deposit: undefined }, NORMAL)).toEqual(DEPOSIT_RULE_OFF)
    expect(maxPartySizeOn(CONFIG, XMAS)).toBe(6)
    expect(settingsOn(CONFIG, XMAS).note?.zh_hk).toBe('聖誕套餐 $888/位')
    expect(widestPartyMax(CONFIG, CLOCK.today)).toBe(10)
    const big = { ...CONFIG, bookingHours: { ...HOURS, special: [{ ...XMAS_DATE, maxPartySize: 30 }] } }
    expect(widestPartyMax(big, CLOCK.today)).toBe(30)
    expect(widestPartyMax(big, '2026-12-25')).toBe(10)
    // Review F6: diners' bound counts only dates they can book now (window 30 days); staff's counts every later date.
    const later = { ...CONFIG, bookingHours: { ...HOURS, special: [{ ...XMAS_DATE, date: '2027-03-01', maxPartySize: 40 }] } }
    expect(widestPartyMax(later, CLOCK.today, { window: true })).toBe(10)
    expect(widestPartyMax(later, CLOCK.today)).toBe(40)
    expect(widestPartyMax(big, CLOCK.today, { window: true })).toBe(30)
    expect(datedDepositRules(CONFIG, CLOCK.today)).toEqual([{ date: XMAS, rule: depositRuleOn(CONFIG, XMAS) }])
  })

  it('a date deposit set to off turns the deposit off that day only', () => {
    const off = { ...XMAS_DATE, deposit: { enabled: false, mode: 'per_guest' as const, amount: 0, fromPartySize: 1 } }
    const c = { ...CONFIG, bookingHours: { ...HOURS, special: [off] } }
    expect(depositRuleOn(c, XMAS).enabled).toBe(false)
    expect(depositRuleOn(c, NORMAL)).toBe(RULE)
  })
})

describe('AC-2 fixed seatings: only those times that day', () => {
  it('slotsFor lists the seatings (with the period label), checkSlot refuses other grid times', () => {
    expect(slotsFor(HOURS, XMAS, CLOCK)).toEqual([{ time: '18:00', label: null }, { time: '20:30', label: null }])
    expect(checkSlot(HOURS, XMAS, '18:00', CLOCK)).toBeNull()
    expect(checkSlot(HOURS, XMAS, '19:00', CLOCK)).toBe('outside_hours')
    expect(slotsFor(HOURS, NORMAL, CLOCK).length).toBe(8)
  })

  it('suggestions on the date offer only seatings', () => {
    expect(suggestTimes(HOURS, XMAS, '19:00', CLOCK, 2)).toEqual([{ date: XMAS, time: '18:00' }, { date: XMAS, time: '20:30' }])
  })

  it('seated counting (dining time 120) and the date limit 6 apply to the seatings', () => {
    const room: RoomState = { counts: { [XMAS]: { '18:00': 4 } }, stops: [] }
    expect(roomFor(HOURS, { date: XMAS, time: '18:00', partySize: 3 }, room)).toEqual({ kind: 'full', scope: 'slot', guests: 4, limit: 6 })
    expect(roomFor(HOURS, { date: XMAS, time: '20:30', partySize: 6 }, room)).toBeNull()
    // 18:00 + 120 min ends 20:00: still seated at 19:30 would matter, but 20:30 is free.
    expect(availableTimes(HOURS, XMAS, CLOCK, fitsFor(HOURS, room, 3))).toEqual(['20:30'])
  })

  it('the per-meal limit applies to the seatings', () => {
    const meal = { ...HOURS, special: [{ ...XMAS_DATE, limits: { perSlot: null, perMeal: 8 } }] }
    const room: RoomState = { counts: { [XMAS]: { '18:00': 6 } }, stops: [] }
    expect(roomFor(meal, { date: XMAS, time: '20:30', partySize: 4 }, room)).toEqual({ kind: 'full', scope: 'meal', guests: 6, limit: 8 })
  })
})

describe('AC-3 the date dining time and limits feed every room view', () => {
  it('roomCheckFor (the SQL refusal inputs) carries the date limits and dining time', () => {
    expect(roomCheckFor(HOURS, XMAS, '18:00')).toMatchObject({ perSlot: 6, perMeal: 40, tableMinutes: 120 })
    expect(roomCheckFor(HOURS, NORMAL, '18:00')).toMatchObject({ perSlot: 20, perMeal: 40, tableMinutes: null })
  })

  it('hoursOn changes only the date asked for', () => {
    expect(hoursOn(HOURS, XMAS)).toMatchObject({ tableMinutes: 120, limits: { perSlot: 6, perMeal: 40 } })
    expect(hoursOn(HOURS, NORMAL)).toBe(HOURS)
  })

  it('calendar capacity: the seatings as slots, the date limit, the badge', () => {
    const room: RoomState = { counts: { [XMAS]: { '18:00': 6, '20:30': 6 } }, stops: [] }
    const day = capacityDay(HOURS, XMAS, room, CLOCK)
    expect(day.periods[0].slots.map((s) => [s.time, s.limit, s.full])).toEqual([['18:00', 6, true], ['20:30', 6, true]])
    expect(day.full).toBe(true)
    expect(capacityBadge(HOURS, XMAS, room, CLOCK).full).toBe(true)
  })

  it('staff rules: the date limit, and a seating-only grid', () => {
    const room: RoomState = { counts: { [XMAS]: { '18:00': 4 } }, stops: [] }
    expect(brokenRules(HOURS, { date: XMAS, time: '18:00', partySize: 3 }, room, CLOCK)).toEqual([
      { code: 'slot_full', time: '18:00', guests: 4, limit: 6 },
    ])
    expect(brokenRules(HOURS, { date: XMAS, time: '19:00', partySize: 2 }, room, CLOCK)).toEqual([{ code: 'outside_hours' }])
  })

  it('staff confirm warning (overLimitFor) uses the date limit', async () => {
    const config = { ...DEFAULT_BOOKING_CONFIG, bookingHours: HOURS }
    const booking = { restaurantId: 'r', bookingDate: XMAS, bookingTime: '18:00', partySize: 3, status: 'pending' } as BookingRequest
    const deps = { getConfig: async () => config, room: { readRoom: async () => ({ counts: { [XMAS]: { '18:00': 7 } }, stops: [] }) } }
    expect(await overLimitFor(deps, booking, null)).toEqual({ scope: 'slot', time: '18:00', guests: 7, limit: 6 })
  })
})

describe('AC-1 summary text names the date settings (not the limits)', () => {
  it('zh-HK and en', () => {
    expect(summarize(HOURS, 10, 'zh_hk')).toContain('12月24日 (聖誕) 18:00–21:00，只設 18:00 / 20:30 入座，每枱用餐 2 小時，每枱最多 6 位')
    expect(summarize(HOURS, 10, 'en')).toContain('24 Dec (聖誕) 18:00–21:00, seatings 18:00 / 20:30 only, tables for 2 hours, up to 6 people')
    expect(summarize(HOURS, 10, 'en')).not.toContain('6 guests per time slot')
  })
})

describe('resolve (stored value) is tolerant', () => {
  it('drops seatings outside the periods, bad numbers and a malformed deposit; strips control characters from the note', () => {
    const stored = resolveBookingHours({
      ...HOURS,
      special: [{
        date: XMAS, periods: [{ first: '18:00', last: '21:00' }], seatings: ['17:00', '18:00', 'x'], tableMinutes: 45,
        limits: { perSlot: 0, perMeal: 5 }, maxPartySize: 500, note: { zh_hk: 'a\u0007b\nc', en: 7 },
        deposit: { enabled: true, mode: 'per_guest', amount: 2, fromPartySize: 1 },
      }],
    })!
    expect(stored.special[0]).toEqual({
      date: XMAS, periods: [{ first: '18:00', last: '21:00' }], seatings: ['18:00'], limits: { perSlot: null, perMeal: 5 }, note: { zh_hk: 'ab\nc', en: '' },
    })
  })
})
