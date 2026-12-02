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
  let seated = 0
  for (const [time, guests] of Object.entries(day)) {
    const start = toMinutes(time)
    if (start <= at && at < start + tableMinutes) seated += guests
  }
  return seated
}

/**
 * The guests a request at `time` is checked against under the per-slot limit
 * (fits when `slotLoad + party ≤ limit`): with a dining time, the most guests
 * seated during its stay; without one, the guests arriving at `time`.
 */
export function slotLoad(day: DayGuests, time: string, tableMinutes: number | null): number {
  if (tableMinutes === null) return day[time] ?? 0
  const start = toMinutes(time)
  const end = Math.min(start + tableMinutes, DAY_END_MINUTES)
  let peak = seatedAt(day, start, tableMinutes)
  for (const t of Object.keys(day)) {
    const m = toMinutes(t)
    if (m > start && m < end) peak = Math.max(peak, seatedAt(day, m, tableMinutes))
  }
  return peak
}

/**
 * The staff calendar's per-slot number: guests seated at `time` with a dining
 * time, guests arriving at `time` without one.
 */
export function slotSeated(day: DayGuests, time: string, tableMinutes: number | null): number {
  return tableMinutes === null ? (day[time] ?? 0) : seatedAt(day, toMinutes(time), tableMinutes)
}
