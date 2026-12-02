// BOOK-023 (owner default 2026-12-02, BOOK-019 review decision 5): with dining
// time 不限, a change request no longer counts its own original booking against
// the per-slot and per-meal limits (BOOK-019 already did this with a dining time
// set). Every other booking still counts. Migration 104 mirrors it in SQL.
// Clock: Wed 2026-12-02 10:00 HK; 2026-12-05 is a Saturday.
import { describe, it, expect } from 'vitest'
import { EMPTY_BOOKING_HOURS, type BookingHours } from '@/domain/value-objects/booking-hours'
import { roomFor, roomWithoutReplaced, type RoomState } from '@/domain/services/booking-room'
import { earlyFull } from '@/application/booking/booking-room-check'

const CLOCK = { today: '2026-12-02', nowTime: '10:00' }
const DAY = '2026-12-05'
const dinner = [{ label: '晚市', first: '17:00', last: '21:00' }]
const hoursWith = (perSlot: number | null, perMeal: number | null): BookingHours => ({
  ...EMPTY_BOOKING_HOURS,
  scheduleEnabled: true,
  weekly: { mon: dinner, tue: dinner, wed: dinner, thu: dinner, fri: dinner, sat: dinner, sun: dinner },
  intervalMinutes: 30,
  aheadDays: 30,
  tableMinutes: null,
  limits: { perSlot, perMeal },
})
const SLOT_20 = hoursWith(20, null)
const MEAL_20 = hoursWith(null, 20)
const roomOf = (day: Record<string, number>): RoomState => ({ counts: { [DAY]: day }, stops: [] })
// The confirmed 18:00 table of 10 the diner asks to change.
const ORIGINAL = { date: DAY, time: '18:00', partySize: 10 }
const ask = (time: string, partySize: number) => ({ date: DAY, time, partySize })

describe('BOOK-023: 不限, a change request does not count its own original', () => {
  it('per-slot 20: 18:00×10 changed to 18:00×12 fits; a NEW party of 12 at 18:00 is still full', () => {
    const room = roomOf({ '18:00': 10 })
    expect(roomFor(SLOT_20, ask('18:00', 12), roomWithoutReplaced(room, ORIGINAL))).toBeNull()
    expect(roomFor(SLOT_20, ask('18:00', 12), room)).toEqual({ kind: 'full', scope: 'slot', guests: 10, limit: 20 })
  })

  it('per-slot 20: every other booking at the time still counts (18:00×10 original + 8 others)', () => {
    const room = roomWithoutReplaced(roomOf({ '18:00': 18 }), ORIGINAL)
    expect(roomFor(SLOT_20, ask('18:00', 12), room)).toBeNull()
    expect(roomFor(SLOT_20, ask('18:00', 13), room)).toEqual({ kind: 'full', scope: 'slot', guests: 8, limit: 20 })
  })

  it('per-meal 20: 18:00×10 changed to 18:00×12 or 19:00×12 fits; a NEW party of 12 is still full', () => {
    const room = roomOf({ '18:00': 10 })
    const without = roomWithoutReplaced(room, ORIGINAL)
    expect(roomFor(MEAL_20, ask('18:00', 12), without)).toBeNull()
    expect(roomFor(MEAL_20, ask('19:00', 12), without)).toBeNull()
    expect(roomFor(MEAL_20, ask('18:00', 12), room)).toEqual({ kind: 'full', scope: 'meal', guests: 10, limit: 20 })
    expect(roomFor(MEAL_20, ask('19:00', 12), room)).toEqual({ kind: 'full', scope: 'meal', guests: 10, limit: 20 })
  })

  it('the original on another date leaves this date\'s counts as they are', () => {
    const room: RoomState = { counts: { [DAY]: { '18:00': 10 }, '2026-12-06': { '18:00': 10 } }, stops: [] }
    const without = roomWithoutReplaced(room, { ...ORIGINAL, date: '2026-12-06' })
    expect(roomFor(SLOT_20, ask('18:00', 12), without)).toEqual({ kind: 'full', scope: 'slot', guests: 10, limit: 20 })
  })

  it('through earlyFull (agent propose / confirm change): the change fits, a new party is refused', async () => {
    const reader = { readRoom: async () => roomOf({ '18:00': 10 }) }
    const ctx = { restaurantId: 'r1', hours: SLOT_20, clock: CLOCK }
    expect(await earlyFull(reader, ctx, ask('18:00', 12), ORIGINAL)).toBeNull()
    expect((await earlyFull(reader, ctx, ask('18:00', 12)))?.refusal).toEqual({ kind: 'full', scope: 'slot', guests: 10, limit: 20 })
  })
})
