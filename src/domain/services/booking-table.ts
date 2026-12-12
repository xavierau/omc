/**
 * BOOK-022 (spec AC-1, AC-3; owner ruling 1b): the free-text Table staff write
 * on a booking, and the clash warning.
 *
 * - The table is trimmed; '' clears it (null); at most 20 characters, as the
 *   database CHECK (migration 102).
 * - Two tables are the same after trimming, ignoring case. A combined table
 *   ("T1+T2") is compared as written, never split.
 * - A clash is another counted booking (pending, confirmed, awaiting_deposit)
 *   on the same date with the same table whose stay overlaps this one's. The
 *   stay is BOOK-019's (`stayOf`): time to time + dining time, or the one slot
 *   when dining time is 不限. A clash warns; it never blocks.
 */
import type { BookingRequest, BookingStatus } from '@/domain/entities/booking-request'
import { stayOf, staysOverlap } from './seated-guests'

export const TABLE_LABEL_MAX_CHARS = 20

/** The slot length a 不限 stay takes when the restaurant set no booking hours (the settings' default interval). */
export const DEFAULT_SLOT_MINUTES = 30

/** The statuses whose guests are in the counts (as `booking_room_refusal` counts them). */
export const COUNTED_STATUSES: readonly BookingStatus[] = ['pending', 'confirmed', 'awaiting_deposit']

export const isCounted = (status: BookingStatus): boolean => COUNTED_STATUSES.includes(status)

export type TableLabelError = 'invalid' | 'too_long'
export type ParsedTableLabel = { ok: true; value: string | null } | { ok: false; error: TableLabelError }

/** The request body's `table`: a string (trimmed, '' = clear) or null (clear). */
export function parseTableLabel(raw: unknown): ParsedTableLabel {
  if (raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false, error: 'invalid' }
  const value = raw.trim()
  if (value === '') return { ok: true, value: null }
  return [...value].length > TABLE_LABEL_MAX_CHARS ? { ok: false, error: 'too_long' } : { ok: true, value }
}

/** Trimmed and case-insensitive; "T1+T2" stays one table. */
export const tableKey = (label: string): string => label.trim().toLocaleLowerCase('en')

export const sameTable = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && tableKey(a) !== '' && tableKey(a) === tableKey(b)

export type TableBooking = Pick<BookingRequest, 'id' | 'bookingDate' | 'bookingTime' | 'status' | 'name' | 'partySize'> & {
  tableLabel: string | null
  /** A change request's original (AGENT-003); null otherwise. */
  replacesBookingId: string | null
}

/** A booking and its change request are one party: they never clash with each other. */
const samePartyAs = (a: { id: string; replacesBookingId?: string | null }, b: { id: string; replacesBookingId?: string | null }) =>
  a.id === b.id || a.replacesBookingId === b.id || b.replacesBookingId === a.id

export interface TableClashRules {
  /** 每枱用餐時間; null = 不限 (the stay is one slot). */
  tableMinutes: number | null
  /** The slot interval: one slot's length under 不限. */
  slotMinutes: number
}

/**
 * The other counted bookings on `booking`'s date with `table` whose stays
 * overlap its stay, by time; its own change request (or original) is the same
 * party, never a clash. None when the table is cleared or the booking
 * itself is not counted (a cancelled booking holds no table).
 */
export function tableClash(
  bookings: readonly TableBooking[],
  booking: Omit<TableBooking, 'tableLabel' | 'replacesBookingId'> & { replacesBookingId?: string | null },
  table: string | null,
  rules: TableClashRules
): TableBooking[] {
  if (!table || !isCounted(booking.status)) return []
  const stay = stayOf(booking.bookingTime, rules.tableMinutes, rules.slotMinutes)
  return bookings
    .filter((b) =>
      !samePartyAs(b, booking) &&
      b.bookingDate === booking.bookingDate &&
      isCounted(b.status) &&
      sameTable(b.tableLabel, table) &&
      staysOverlap(stay, stayOf(b.bookingTime, rules.tableMinutes, rules.slotMinutes)))
    .sort((a, b) => a.bookingTime.localeCompare(b.bookingTime))
}
