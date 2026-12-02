/**
 * BOOK-022 (spec AC-1, AC-3; UI Feedback States): staff set, change or clear
 * a booking's Table.
 *
 * - Any staff member who can edit a booking (admin/staff, the route's guard)
 *   may; the restaurant comes only from the session, and every read and the
 *   write are scoped by it (R2).
 * - The table is trimmed, '' or null clears it, at most 20 characters.
 * - Another counted booking on the same date with the same table and an
 *   overlapping stay is a clash: the answer lists them and nothing is saved,
 *   unless the body says `confirmClash: true` (Save anyway). A clash warns,
 *   never blocks.
 * - Nothing is sent to the guest; booking mode off refuses it like every
 *   staff write (BOOK-013 R6).
 */
import type { BookingRequest } from '@/domain/entities/booking-request'
import type { BookingSettingsReader } from '@/domain/ports/booking'
import type { BookingTableStore } from '@/domain/ports/staff-booking'
import { DEFAULT_SLOT_MINUTES, parseTableLabel, tableClash, type TableBooking, type TableLabelError } from '@/domain/services/booking-table'
import { hoursOn } from '@/domain/value-objects/booking-hours'
import { UUID } from './staff-booking-shared'

export interface SetBookingTableDeps {
  store: BookingTableStore
  settings: Pick<BookingSettingsReader, 'getConfig'>
}

export interface SetBookingTableInput {
  restaurantId: string
  bookingId: string
  body: unknown
}

/** What the clash warning names: "T3 is also booked 19:00 for 陳生 (4)". */
export interface TableClashView {
  id: string
  time: string
  name: string | null
  partySize: number
  table: string
}

export type SetBookingTableResult =
  | { ok: true; booking: BookingRequest }
  | { ok: false; reason: 'invalid'; error: TableLabelError }
  | { ok: false; reason: 'clash'; clashes: TableClashView[] }
  | { ok: false; reason: 'not_found' | 'booking_off' }

const asRecord = (raw: unknown) => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null)

const clashView = (b: TableBooking): TableClashView => ({
  id: b.id, time: b.bookingTime, name: b.name, partySize: b.partySize, table: b.tableLabel ?? '',
})

export async function setBookingTable(deps: SetBookingTableDeps, input: SetBookingTableInput): Promise<SetBookingTableResult> {
  const body = asRecord(input.body)
  if (!body || !('table' in body)) return { ok: false, reason: 'invalid', error: 'invalid' }
  const parsed = parseTableLabel(body.table)
  if (!parsed.ok) return { ok: false, reason: 'invalid', error: parsed.error }
  if (!UUID.test(input.bookingId)) return { ok: false, reason: 'not_found' }
  const config = await deps.settings.getConfig(input.restaurantId)
  if (config.mode === 'off') return { ok: false, reason: 'booking_off' }
  const booking = await deps.store.find(input.bookingId, input.restaurantId)
  if (!booking) return { ok: false, reason: 'not_found' }
  if (parsed.value !== null && body.confirmClash !== true) {
    // BOOK-020: a special date's own dining time applies on that date.
    const hours = config.bookingHours ? hoursOn(config.bookingHours, booking.bookingDate) : null
    const rules = { tableMinutes: hours?.tableMinutes ?? null, slotMinutes: hours?.intervalMinutes ?? DEFAULT_SLOT_MINUTES }
    const others = await deps.store.listTablesOn(input.restaurantId, booking.bookingDate)
    const clashes = tableClash(others, booking, parsed.value, rules)
    if (clashes.length > 0) return { ok: false, reason: 'clash', clashes: clashes.map(clashView) }
  }
  const saved = await deps.store.setTable({ id: input.bookingId, restaurantId: input.restaurantId, table: parsed.value })
  return saved ? { ok: true, booking: saved } : { ok: false, reason: 'not_found' }
}
