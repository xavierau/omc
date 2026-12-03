/**
 * BOOK-010 (plan D4, spec S2): "is there room" — the second half of the one
 * rule check every booking channel shares (BOOK-009 `checkSlot` is the
 * first). Pure: the guest counts and the stops are read by the caller.
 *
 * A request fits when, on its date, the day, its period and its slot are not
 * stopped, `slot guests + party ≤ perSlot` and `period guests + party ≤
 * perMeal`. BOOK-019: with a dining time set, slot guests are the most guests
 * still seated during the request's stay (`slotLoad`, seated-guests.ts). Guests = party sizes of pending + confirmed bookings (unverified
 * agent bookings never count). A period is keyed by its label, or by
 * "first-last" when it has none (the key staff stop by).
 *
 * The app answers early with these functions; the database function
 * `insert_booking_request_if_room` (migration 092) is the final authority
 * under concurrent requests, and gets its inputs from `roomCheckFor`.
 */
import { countsForRoom, type BookingStatus } from '@/domain/entities/booking-request'
import { hoursOn, seatingsOn, type BookingHours, type BookingPeriod } from '@/domain/value-objects/booking-hours'
import { limitsOf } from '@/domain/value-objects/booking-limits'
import { periodsOn, slotsFor, type BookingClock } from './booking-hours'
import { fromMinutes, toMinutes } from './booking-calendar'
import { slotLoad } from './seated-guests'

export type StopScope = 'day' | 'period' | 'slot'

/** What a stop applies to: a date, plus the period key (scope period) or the HH:MM slot (scope slot). */
export interface StopTarget {
  date: string
  scope: StopScope
  periodLabel: string | null
  time: string | null
}

export interface BookingStop extends StopTarget {
  stoppedById: string | null
  /** Shown to staff ("Amy · 14:02"). */
  stoppedByName: string | null
  stoppedAt: string
}

/** date (YYYY-MM-DD) → slot time (HH:MM) → guests. */
export type GuestCounts = Record<string, Record<string, number>>

export interface RoomState {
  counts: GuestCounts
  stops: BookingStop[]
}

export const EMPTY_ROOM: RoomState = { counts: {}, stops: [] }

export type RoomRefusal =
  | { kind: 'stopped'; scope: StopScope }
  | { kind: 'full'; scope: 'slot' | 'meal'; guests: number; limit: number }

/** The inputs the database function needs for one slot (period rules stay here). */
export interface RoomCheck {
  periodKey: string | null
  periodFirst: string | null
  periodLast: string | null
  perSlot: number | null
  perMeal: number | null
  /** BOOK-019: the dining time; null = the per-slot limit counts arrivals at the exact time. */
  tableMinutes: number | null
}

export interface RoomRequest {
  date: string
  time: string
  partySize: number
}

/** True when a date + time can take a party now. */
export type SlotFits = (date: string, time: string) => boolean

/**
 * Whether room rules (limits and stops) apply to this restaurant at all:
 * only when booking hours are set and the schedule is in use (BOOK-009's
 * `scheduleEnabled` switch on), since periods and slots come from them.
 * Without hours, or with the switch off, every channel is exactly BOOK-009
 * (spec AC-3); stored limits and stops come back when it is switched on.
 */
export function roomApplies(hours: BookingHours | null | undefined): hours is BookingHours {
  return !!hours && hours.scheduleEnabled
}

export const periodKey = (p: BookingPeriod): string => p.label ?? `${p.first}-${p.last}`

/** The period whose booking times contain `time` on `date`, or null. */
export function periodAt(hours: BookingHours, date: string, time: string): BookingPeriod | null {
  return periodsOn(hours, date).find((p) => p.first <= time && time <= p.last) ?? null
}

/**
 * The period's grid times (first, first + interval, …, ≤ last). BOOK-020: on
 * a special date with fixed seatings (`date` given), its seatings inside the period.
 */
export function periodSlotTimes(hours: BookingHours, p: BookingPeriod, date?: string): string[] {
  const seatings = date === undefined ? null : seatingsOn(hours, date)
  if (seatings) return seatings.filter((t) => p.first <= t && t <= p.last)
  const times: string[] = []
  for (let m = toMinutes(p.first); m <= toMinutes(p.last); m += hours.intervalMinutes) times.push(fromMinutes(m))
  return times
}

/** Guests at any time inside the period's range (off-grid bookings included, as the database counts). */
export function periodGuests(counts: GuestCounts, date: string, p: BookingPeriod): number {
  return Object.entries(counts[date] ?? {})
    .filter(([time]) => p.first <= time && time <= p.last)
    .reduce((sum, [, guests]) => sum + guests, 0)
}

export const sameStopTarget = (a: StopTarget, b: StopTarget) =>
  a.date === b.date && a.scope === b.scope && (a.periodLabel ?? null) === (b.periodLabel ?? null) && (a.time ?? null) === (b.time ?? null)

export function stopOf(stops: readonly BookingStop[], target: StopTarget): BookingStop | null {
  return stops.find((s) => sameStopTarget(s, target)) ?? null
}

/** The stop that closes `date` + `time` (day, then its period, then the slot), or null. */
function stoppedBy(stops: readonly BookingStop[], date: string, time: string, period: BookingPeriod | null): StopScope | null {
  if (stopOf(stops, { date, scope: 'day', periodLabel: null, time: null })) return 'day'
  if (period && stopOf(stops, { date, scope: 'period', periodLabel: periodKey(period), time: null })) return 'period'
  return stopOf(stops, { date, scope: 'slot', periodLabel: null, time }) ? 'slot' : null
}

/** Spec S2: why `request` does not fit, or null when it does. */
export function roomFor(hours: BookingHours, request: RoomRequest, room: RoomState): RoomRefusal | null {
  const at = slotState(hours, request.date, request.time, room)
  if (at.stopped) return { kind: 'stopped', scope: at.stopped }
  const { partySize } = request
  if (at.perSlot !== null && at.atSlot + partySize > at.perSlot) return { kind: 'full', scope: 'slot', guests: at.atSlot, limit: at.perSlot }
  if (at.perMeal !== null && at.atMeal + partySize > at.perMeal) return { kind: 'full', scope: 'meal', guests: at.atMeal, limit: at.perMeal }
  return null
}

/**
 * The largest party in 0..max that `roomFor` lets in at `date` + `time` (0 when stopped or full).
 * BOOK-019 (review finding 6): the slot's load is computed once, not once per party size tried.
 */
export function largestParty(hours: BookingHours, room: RoomState, date: string, time: string, max: number): number {
  const at = slotState(hours, date, time, room)
  if (at.stopped) return 0
  const slotRoom = at.perSlot === null ? max : at.perSlot - at.atSlot
  const mealRoom = at.perMeal === null ? max : at.perMeal - at.atMeal
  return Math.max(0, Math.min(max, slotRoom, mealRoom))
}

/** The stop, the limits and the guests they count for one date + time (`perMeal` null outside a period). */
function slotState(stored: BookingHours, date: string, time: string, room: RoomState) {
  // BOOK-020: the date's own dining time and limits (a special date's overrides).
  const hours = hoursOn(stored, date)
  const period = periodAt(hours, date, time)
  const { perSlot, perMeal } = limitsOf(hours)
  return {
    stopped: stoppedBy(room.stops, date, time, period),
    perSlot,
    atSlot: slotLoad(room.counts[date] ?? {}, time, hours.tableMinutes),
    perMeal: period ? perMeal : null,
    atMeal: period ? periodGuests(room.counts, date, period) : 0,
  }
}

/** BOOK-019: the booking a change request would replace; BOOK-023: with its status, since only a counted one is in the counts. */
export interface ReplacedSlot {
  date: string
  time: string
  partySize: number
  status: BookingStatus
}

/**
 * BOOK-019, BOOK-023: the room a change request is checked in. The booking it
 * replaces comes off the counts (slot and meal), with a dining time or 不限:
 * confirming the change cancels it, so it would otherwise count against its
 * own move (migration 103 leaves `replaces_booking_id` out the same way).
 * Only while it is counted (a declined or cancelled original is not in the
 * counts; SQL excludes by id, so nothing comes off there either). Every
 * other booking still counts.
 */
export function roomWithoutReplaced(room: RoomState, replaced: ReplacedSlot | null | undefined): RoomState {
  if (!replaced || !countsForRoom(replaced.status)) return room
  const time = replaced.time.slice(0, 5)
  const day = { ...(room.counts[replaced.date] ?? {}) }
  day[time] = Math.max(0, (day[time] ?? 0) - replaced.partySize)
  return { ...room, counts: { ...room.counts, [replaced.date]: day } }
}

/** What `insert_booking_request_if_room` needs for this slot; BOOK-020: the date's limits and dining time. */
export function roomCheckFor(stored: BookingHours, date: string, time: string): RoomCheck {
  const hours = hoursOn(stored, date)
  const period = periodAt(hours, date, time)
  const { perSlot, perMeal } = limitsOf(hours)
  return {
    periodKey: period ? periodKey(period) : null,
    periodFirst: period?.first ?? null,
    periodLast: period?.last ?? null,
    perSlot,
    perMeal,
    tableMinutes: hours.tableMinutes,
  }
}

/** A predicate for "a party of `partySize` fits here" (suggestions, availability). */
export function fitsFor(hours: BookingHours, room: RoomState, partySize: number): SlotFits {
  return (date, time) => roomFor(hours, { date, time, partySize }, room) === null
}

/** Spec AC-12/AC-14: the times a diner may pick on `date` now that also fit the party. */
export function availableTimes(hours: BookingHours, date: string, clock: BookingClock, fits: SlotFits): string[] {
  return slotsFor(hours, date, clock)
    .map((s) => s.time)
    .filter((time) => fits(date, time))
}
