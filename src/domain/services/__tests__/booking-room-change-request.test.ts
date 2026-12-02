// BOOK-023 (owner default 2026-12-02, BOOK-019 review decision 5): with dining
// time 不限, a change request no longer counts its own original booking against
// the per-slot and per-meal limits (BOOK-019 already did this with a dining time
// set). Every other booking still counts. Migration 103 mirrors it in SQL.
// Clock: Wed 2026-12-02 10:00 HK; 2026-12-05 is a Saturday.
import { describe, it, expect } from 'vitest'
import { EMPTY_BOOKING_HOURS, type BookingHours } from '@/domain/value-objects/booking-hours'
import { roomFor, roomWithoutReplaced, type RoomState } from '@/domain/services/booking-room'
import { earlyFull } from '@/application/booking/booking-room-check'
import { overLimitFor } from '@/application/booking/booking-over-limit'
import { decideBookingRequest } from '@/application/booking/decide-booking-request'
import { DEFAULT_BOOKING_CONFIG } from '@/domain/value-objects/booking-config'
import type { BookingRequest, BookingStatus } from '@/domain/entities/booking-request'
import { FakeBookingRequests, FakeBookingSender, FakeBookingSettings } from '@/test-utils/fake-booking'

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
const ORIGINAL = { date: DAY, time: '18:00', partySize: 10, status: 'confirmed' as BookingStatus }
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

describe('BOOK-023 review finding 2: only a counted original comes off', () => {
  it.each<BookingStatus>(['declined', 'cancelled', 'no_show', 'lapsed'])('a %s original leaves the counts as they are (others at 18:00 still count)', (status) => {
    const room = roomOf({ '18:00': 10 })
    const without = roomWithoutReplaced(room, { ...ORIGINAL, status })
    expect(without).toBe(room)
    expect(roomFor(SLOT_20, ask('18:00', 12), without)).toEqual({ kind: 'full', scope: 'slot', guests: 10, limit: 20 })
  })

  it.each<BookingStatus>(['pending', 'confirmed', 'awaiting_deposit'])('a %s original comes off', (status) => {
    expect(roomFor(SLOT_20, ask('18:00', 12), roomWithoutReplaced(roomOf({ '18:00': 10 }), { ...ORIGINAL, status }))).toBeNull()
  })
})

describe('BOOK-023 review finding 1: confirming a pending original leaves its open change out (one party)', () => {
  // A pending 18:00×10 and its open change to 18:00×12: both rows count, 22 at 18:00.
  const original = { restaurantId: 'r1', bookingDate: DAY, bookingTime: '18:00', partySize: 10, status: 'pending' } as BookingRequest
  const change = { bookingDate: DAY, bookingTime: '18:00', partySize: 12, status: 'pending' as const }
  const deps = (hours: BookingHours, day: Record<string, number>) => ({
    getConfig: async () => ({ ...DEFAULT_BOOKING_CONFIG, bookingHours: hours }),
    room: { readRoom: async () => roomOf(day) },
  })

  it.each([null, 90] as const)('dining time %s: no false over-limit; without the change row it would be 22 / 20', async (tableMinutes) => {
    const hours = { ...SLOT_20, tableMinutes }
    expect(await overLimitFor(deps(hours, { '18:00': 22 }), original, null, change)).toBeNull()
    expect(await overLimitFor(deps(hours, { '18:00': 22 }), original, null)).toEqual({ scope: 'slot', time: '18:00', guests: 22, limit: 20 })
  })

  it('other diners still count: 12 others + the original = 22 > 20', async () => {
    expect(await overLimitFor(deps(SLOT_20, { '18:00': 34 }), original, null, change)).toEqual({ scope: 'slot', time: '18:00', guests: 22, limit: 20 })
  })

  it('the per-meal limit too', async () => {
    expect(await overLimitFor(deps(MEAL_20, { '18:00': 10, '19:00': 12 }), original, null, { ...change, bookingTime: '19:00' })).toBeNull()
  })

  it.each([null, 90] as const)('through decideBookingRequest (staff confirm the original), dining time %s', async (tableMinutes) => {
    const requests = new FakeBookingRequests()
    const row = (partySize: number, replacesBookingId?: string) =>
      requests.insert({
        restaurantId: 'r1', memberId: null, phone: '+85291234567', name: 'Chan', partySize, bookingDate: DAY,
        bookingTime: '18:00', notes: null, source: 'chat', campaignId: null, token: null, replacesBookingId,
      })
    const orig = await row(10)
    await row(12, orig.id)
    const settings = new FakeBookingSettings()
    settings.restaurants.set('r1', { name: 'Kushiro', logoUrl: null, whatsappNumber: null })
    const decideDeps = {
      requests, settings, sender: new FakeBookingSender(), now: () => new Date('2026-12-02T02:00:00Z'),
      overLimit: deps({ ...SLOT_20, tableMinutes }, { '18:00': 22 }),
    }
    const result = await decideBookingRequest(decideDeps, { restaurantId: 'r1', userId: 'u1', bookingId: orig.id, decision: 'confirmed' })
    expect(result).toMatchObject({ ok: true })
  })
})
