/**
 * BOOK-019 (spec AC-1, AC-2, AC-3): the guests the per-time-slot limit
 * (每個時段最多) counts. The one TS owner of the rule; migration 099's
 * `booking_room_refusal` mirrors it in SQL, and a parity test on a real
 * Postgres runs the same fixtures through both.
 *
 * - Dining time `d` (每枱用餐時間) set: a booking at time t for p guests is
 *   seated over [t, t + d), so `seatedAt(X)` = the party sizes with
 *   t ≤ X < t + d. A request at T must fit beside the most guests seated at
 *   any moment of its own stay [T, T + d). Seats only change when a booking
 *   starts, so that is the maximum of `seatedAt` over T and every booking
 *   start inside (T, T + d), on or off the slot grid.
 * - `d` null (不限): guests arriving at exactly T, as before BOOK-019.
 *
 * Time is minutes from 00:00 of the booking date, and a stay ends at 24:00 at
 * the latest: nothing carries to the next date (spec: Explicitly Not Handled).
 */
import { toMinutes } from './booking-calendar'

/** One date's guest counts: booking time (HH:MM) → party sizes summed. */
export type DayGuests = Readonly<Record<string, number>>

export const DAY_END_MINUTES = 24 * 60

/** Guests seated at minute `at` of the date: bookings with t ≤ at < t + d. */
export function seatedAt(day: DayGuests, at: number, tableMinutes: number): number {
  return seatedIn(indexOf(day), at, tableMinutes)
}

/**
 * The guests a request at `time` is checked against under the per-slot limit
 * (fits when `slotLoad + party ≤ limit`): with a dining time, the most guests
 * seated during its stay; without one, the guests arriving at `time`.
 */
export function slotLoad(day: DayGuests, time: string, tableMinutes: number | null): number {
  if (tableMinutes === null) return day[time] ?? 0
  const ix = indexOf(day)
  const { start, end } = stayOf(time, tableMinutes)
  let peak = seatedIn(ix, start, tableMinutes)
  for (let i = firstAfter(ix.starts, start); i < ix.starts.length && ix.starts[i] < end; i++) {
    peak = Math.max(peak, seatedIn(ix, ix.starts[i], tableMinutes))
  }
  return peak
}

/** A booking's stay in minutes of its date, [start, end). */
export interface Stay {
  start: number
  end: number
}

/**
 * BOOK-022: the stay of a booking at `time`: [t, t + d) with dining time `d`, capped at 24:00 (nothing
 * carries to the next date); with 不限 (`d` null) the one slot it was booked in, [t, t + slotMinutes).
 * The one owner of "stay" for the seated count, the table clash and the Day view's blocks.
 */
export function stayOf(time: string, tableMinutes: number, slotMinutes?: number): Stay
export function stayOf(time: string, tableMinutes: number | null, slotMinutes: number): Stay
export function stayOf(time: string, tableMinutes: number | null, slotMinutes = 0): Stay {
  const start = toMinutes(time)
  return { start, end: Math.min(start + (tableMinutes ?? slotMinutes), DAY_END_MINUTES) }
}

/** Two stays share at least one minute. */
export const staysOverlap = (a: Stay, b: Stay): boolean => a.start < b.end && b.start < a.end

/**
 * The staff calendar's per-slot number: guests seated at `time` with a dining
 * time, guests arriving at `time` without one.
 */
export function slotSeated(day: DayGuests, time: string, tableMinutes: number | null): number {
  return tableMinutes === null ? (day[time] ?? 0) : seatedAt(day, toMinutes(time), tableMinutes)
}

/** A date's booking starts in minutes, ascending, with running guest totals (`prefix[i]` = guests of starts[0..i-1]). */
interface DayIndex {
  starts: number[]
  prefix: number[]
}

// The /b page asks every slot of a 90-day window for several party sizes; a day's counts are read-only
// once loaded (callers copy a day before taking a booking off it), so its index is built once.
const INDEXES = new WeakMap<DayGuests, DayIndex>()

function indexOf(day: DayGuests): DayIndex {
  const cached = INDEXES.get(day)
  if (cached) return cached
  const rows = Object.entries(day).map(([time, guests]) => [toMinutes(time), guests] as const).sort((a, b) => a[0] - b[0])
  const prefix = [0]
  for (const [, guests] of rows) prefix.push(prefix[prefix.length - 1] + guests)
  const ix = { starts: rows.map(([m]) => m), prefix }
  INDEXES.set(day, ix)
  return ix
}

/** The first index whose start is > `minute` (binary search). */
function firstAfter(starts: readonly number[], minute: number): number {
  let lo = 0
  let hi = starts.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (starts[mid] <= minute) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Guests with at − d < t ≤ at, i.e. t ≤ at < t + d. */
function seatedIn(ix: DayIndex, at: number, tableMinutes: number): number {
  return ix.prefix[firstAfter(ix.starts, at)] - ix.prefix[firstAfter(ix.starts, at - tableMinutes)]
}
