// BOOK-019 AC-2/AC-3/AC-5 (domain wiring): every TS view of the per-slot
// limit uses the seated count when a dining time is set, and nothing changes
// with dining time 不限. The owner's walk: d=90, perSlot 8, 12:00×4, 12:30×4.
// Clock: Wed 2026-12-02 10:00 HK; 2026-12-05 is a Saturday.
import { describe, it, expect } from 'vitest'
import { EMPTY_BOOKING_HOURS, type BookingHours } from '@/domain/value-objects/booking-hours'
import { suggestTimes } from '@/domain/services/booking-hours'
import { availableTimes, fitsFor, roomCheckFor, roomFor, type RoomState } from '@/domain/services/booking-room'
import { capacityBadge, capacityDay, slotBadge } from '@/domain/services/booking-capacity'
import { brokenRules } from '@/domain/services/staff-booking-rules'
import { overLimitFor } from '@/application/booking/booking-over-limit'
import { DEFAULT_BOOKING_CONFIG } from '@/domain/value-objects/booking-config'
import type { BookingRequest } from '@/domain/entities/booking-request'

const CLOCK = { today: '2026-12-02', nowTime: '10:00' }
const DAY = '2026-12-05'
const lunch = [{ label: '午市', first: '12:00', last: '14:30' }]
const BASE: BookingHours = {
  ...EMPTY_BOOKING_HOURS,
  weekly: { mon: lunch, tue: lunch, wed: lunch, thu: lunch, fri: lunch, sat: lunch, sun: lunch },
  intervalMinutes: 30,
  aheadDays: 30,
  limits: { perSlot: 8, perMeal: null },
}
const SEATED: BookingHours = { ...BASE, tableMinutes: 90 }
const ROOM: RoomState = { counts: { [DAY]: { '12:00': 4, '12:30': 4 } }, stops: [] }

describe('BOOK-019 seated slot limit through the TS callers', () => {
  it('AC-2: 13:00 is full for 2 (12:00 and 12:30 still seated); 13:30 fits', () => {
    expect(roomFor(SEATED, { date: DAY, time: '13:00', partySize: 2 }, ROOM)).toEqual({ kind: 'full', scope: 'slot', guests: 8, limit: 8 })
    expect(roomFor(SEATED, { date: DAY, time: '13:30', partySize: 2 }, ROOM)).toBeNull()
    expect(availableTimes(SEATED, DAY, CLOCK, fitsFor(SEATED, ROOM, 2))).toEqual(['13:30', '14:00', '14:30'])
  })

  it('AC-5: suggestions only offer times that fit their whole stay (13:00 for 2 → 13:30 first)', () => {
    expect(suggestTimes(SEATED, DAY, '13:00', CLOCK, 3, fitsFor(SEATED, ROOM, 2))).toEqual([
      { date: DAY, time: '13:30' }, { date: DAY, time: '14:00' }, { date: DAY, time: '14:30' },
    ])
  })

  it('AC-3: dining time 不限 keeps exact-time counting (13:00 fits, 12:00 fits 4 more)', () => {
    expect(roomFor(BASE, { date: DAY, time: '13:00', partySize: 2 }, ROOM)).toBeNull()
    expect(availableTimes(BASE, DAY, CLOCK, fitsFor(BASE, ROOM, 4))).toEqual(['12:00', '12:30', '13:00', '13:30', '14:00', '14:30'])
  })

  it('roomCheckFor carries the dining time to the database check', () => {
    expect(roomCheckFor(SEATED, DAY, '13:00').tableMinutes).toBe(90)
    expect(roomCheckFor(BASE, DAY, '13:00').tableMinutes).toBeNull()
  })

  it('AC-5: the staff calendar shows seated guests per slot (8 at 12:30) and Full where /b is full', () => {
    const p = capacityDay(SEATED, DAY, ROOM).periods[0]
    const view = p.slots.map((s) => [s.time, s.guests, slotBadge(p, s)])
    expect(view).toEqual([
      ['12:00', 4, 'full'], ['12:30', 8, 'full'], ['13:00', 8, 'full'], ['13:30', 4, null], ['14:00', 0, null], ['14:30', 0, null],
    ])
    expect(capacityBadge(SEATED, DAY, ROOM).full).toBe(false)
  })

  it('AC-3: with 不限 the staff calendar is the arrivals count, as before', () => {
    const p = capacityDay(BASE, DAY, ROOM).periods[0]
    expect(p.slots.map((s) => [s.time, s.guests, slotBadge(p, s)])).toEqual([
      ['12:00', 4, null], ['12:30', 4, null], ['13:00', 0, null], ['13:30', 0, null], ['14:00', 0, null], ['14:30', 0, null],
    ])
  })

  it('AC-5: the staff warning shows the seated count; staff may still book (rules listed, never refused)', () => {
    expect(brokenRules(SEATED, { date: DAY, time: '13:00', partySize: 2 }, ROOM, CLOCK)).toEqual([
      { code: 'slot_full', time: '13:00', guests: 8, limit: 8 },
    ])
    expect(brokenRules(BASE, { date: DAY, time: '13:00', partySize: 2 }, ROOM, CLOCK)).toEqual([])
  })

  it('an edit does not count against itself: moving the 12:30 table to 13:00 fits', () => {
    const own = { date: DAY, time: '12:30', partySize: 4, counted: true }
    expect(brokenRules(SEATED, { date: DAY, time: '13:00', partySize: 4 }, ROOM, CLOCK, own)).toEqual([])
  })

  it('AC-5: confirming a pending 13:00 table warns with the seated count (itself included); 不限 does not', async () => {
    const counts = { [DAY]: { '12:00': 4, '12:30': 4, '13:00': 2 } }
    const deps = (bookingHours: BookingHours) => ({
      getConfig: async () => ({ ...DEFAULT_BOOKING_CONFIG, bookingHours }),
      room: { readRoom: async () => ({ counts, stops: [] }) },
    })
    const pending = { restaurantId: 'r1', bookingDate: DAY, bookingTime: '13:00', partySize: 2, status: 'pending' } as BookingRequest
    expect(await overLimitFor(deps(SEATED), pending, null)).toEqual({ scope: 'slot', time: '13:00', guests: 10, limit: 8 })
    expect(await overLimitFor(deps(BASE), pending, null)).toBeNull()
  })
})
