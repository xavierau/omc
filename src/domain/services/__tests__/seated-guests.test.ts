// BOOK-019 AC-1/AC-2/AC-3 (domain): the per-slot limit counts guests still
// seated when a dining time is set. Properties against a brute-force scan of
// every minute of the stay, written independently of the implementation.
import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import { DAY_END_MINUTES, seatedAt, slotLoad, slotSeated, type DayGuests } from '@/domain/services/seated-guests'

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

/** Brute force: the most guests seated at any single minute of [T, min(T + d, 24:00)). */
function bruteLoad(day: DayGuests, time: string, d: number): number {
  const start = mins(time)
  let peak = 0
  for (let m = start; m < Math.min(start + d, DAY_END_MINUTES); m++) {
    let seated = 0
    for (const [t, g] of Object.entries(day)) if (mins(t) <= m && m < mins(t) + d) seated += g
    peak = Math.max(peak, seated)
  }
  return peak
}

// Off-grid times included (staff bookings): any minute of the day, 5-minute steps and exact minutes.
const minute = fc.integer({ min: 0, max: DAY_END_MINUTES - 1 })
const dayGuests = fc
  .array(fc.tuple(minute, fc.integer({ min: 1, max: 12 })), { maxLength: 25 })
  .map((rows) => {
    const day: Record<string, number> = {}
    for (const [m, g] of rows) day[hhmm(m)] = (day[hhmm(m)] ?? 0) + g
    return day as DayGuests
  })
const tableMinutes = fc.constantFrom(90, 120, 150, 180)

describe('BOOK-019 slotLoad', () => {
  it('AC-2: with a dining time, equals the brute-force maximum over every minute of the stay', () => {
    fc.assert(
      fc.property(dayGuests, minute, tableMinutes, (day, at, d) => {
        expect(slotLoad(day, hhmm(at), d)).toBe(bruteLoad(day, hhmm(at), d))
      }),
      { numRuns: 2000 }
    )
  })

  it('AC-3: without a dining time, equals the guests arriving at exactly that time', () => {
    fc.assert(
      fc.property(dayGuests, minute, (day, at) => {
        expect(slotLoad(day, hhmm(at), null)).toBe(day[hhmm(at)] ?? 0)
        expect(slotSeated(day, hhmm(at), null)).toBe(day[hhmm(at)] ?? 0)
      })
    )
  })

  it('AC-1: seatedAt counts a booking from its start up to (not including) start + d', () => {
    fc.assert(
      fc.property(minute, fc.integer({ min: 1, max: 12 }), tableMinutes, minute, (t, p, d, x) => {
        const inside = t <= x && x < t + d
        expect(seatedAt({ [hhmm(t)]: p }, x, d)).toBe(inside ? p : 0)
      })
    )
  })

  it('the owner walk: d=90, 12:00×4 and 12:30×4 → 13:00 checks 8 (12:30 still seated), 13:30 checks 4', () => {
    const day = { '12:00': 4, '12:30': 4 }
    expect(slotLoad(day, '13:00', 90)).toBe(8)
    expect(slotLoad(day, '13:30', 90)).toBe(4)
    expect(slotLoad(day, '14:00', 90)).toBe(0)
    expect(slotSeated(day, '12:30', 90)).toBe(8)
    expect(slotSeated(day, '13:30', 90)).toBe(4)
  })

  it('a request is checked against bookings that start later inside its stay (11:30 meets 12:30)', () => {
    const day = { '12:00': 4, '12:30': 4 }
    expect(slotLoad(day, '11:30', 90)).toBe(8)
    expect(slotLoad(day, '11:00', 90)).toBe(4)
    expect(slotLoad(day, '11:00', 120)).toBe(8)
  })

  it('an off-grid staff booking counts at its own time (12:10 inside a 12:00 slot stay)', () => {
    expect(slotLoad({ '12:10': 6 }, '12:00', 90)).toBe(6)
    expect(slotLoad({ '12:10': 6 }, '13:40', 90)).toBe(0)
    expect(slotLoad({ '12:10': 6 }, '13:30', 90)).toBe(6)
  })

  it('across meals: a 14:30 booking with d=120 counts at a 16:00 dinner slot', () => {
    expect(slotLoad({ '14:30': 5 }, '16:00', 120)).toBe(5)
    expect(slotLoad({ '14:30': 5 }, '16:30', 120)).toBe(0)
  })

  it('midnight: a stay ends at 24:00 and nothing wraps to 00:00 of the same date', () => {
    expect(slotLoad({ '23:00': 4 }, '23:30', 120)).toBe(4)
    expect(slotLoad({ '23:00': 4 }, '00:00', 120)).toBe(0)
    expect(slotLoad({ '23:00': 4 }, '00:30', 120)).toBe(0)
    expect(slotLoad({ '00:30': 4 }, '23:00', 180)).toBe(0)
    expect(slotSeated({ '23:00': 4 }, '00:30', 120)).toBe(0)
  })
})
