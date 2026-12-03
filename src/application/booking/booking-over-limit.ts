/**
 * BOOK-010 (spec AC-10): would confirming this pending request take its slot
 * or its meal over a guest limit? Staff are asked, never blocked.
 *
 * A pending request already counts (pending + confirmed), so the count after
 * confirming is today's count; for a change request, the original it
 * replaces is cancelled by the confirm, so the original's guests come off
 * when it sits in the same slot / meal. BOOK-023: confirming a pending
 * original that an open change request replaces, the change comes off the
 * same way (one party, two rows; in both dining-time modes).
 */
import { countsForRoom, type BookingRequest } from '@/domain/entities/booking-request'
import type { BookingRoomReader } from '@/domain/ports/booking'
import { periodAt, periodGuests, periodKey, roomApplies, type GuestCounts } from '@/domain/services/booking-room'
import { slotLoad } from '@/domain/services/seated-guests'
import { limitsOf } from '@/domain/value-objects/booking-limits'
import type { BookingConfig } from '@/domain/value-objects/booking-config'
import { hoursOn } from '@/domain/value-objects/booking-hours'

export type OverLimit =
  | { scope: 'slot'; time: string; guests: number; limit: number }
  | { scope: 'meal'; period: string; guests: number; limit: number }

export interface OverLimitDeps {
  getConfig(restaurantId: string): Promise<BookingConfig>
  room: BookingRoomReader
}

type Slot = Pick<BookingRequest, 'bookingDate' | 'bookingTime' | 'partySize' | 'status'>

/** The counts with the other row of the same party taken off (the replaced original, or BOOK-023 the open change). */
function withoutSameParty(counts: GuestCounts, date: string, original: Slot | null): GuestCounts {
  if (!original || original.bookingDate !== date || !countsForRoom(original.status)) return counts
  const day = { ...(counts[date] ?? {}) }
  day[original.bookingTime] = (day[original.bookingTime] ?? 0) - original.partySize
  return { ...counts, [date]: day }
}

/**
 * `original`: the booking a change request replaces (checking the change).
 * `openChange` (BOOK-023): the open change request replacing this booking (checking a pending original).
 */
export async function overLimitFor(
  deps: OverLimitDeps,
  booking: BookingRequest,
  original: Slot | null,
  openChange: Slot | null = null
): Promise<OverLimit | null> {
  const stored = (await deps.getConfig(booking.restaurantId)).bookingHours
  if (!roomApplies(stored) || booking.status !== 'pending') return null
  // BOOK-020: the booking date's own limits and dining time.
  const hours = hoursOn(stored, booking.bookingDate)
  const { perSlot, perMeal } = limitsOf(hours)
  if (perSlot === null && perMeal === null) return null
  const date = booking.bookingDate
  const read = (await deps.room.readRoom(booking.restaurantId, date, date)).counts
  const counts = withoutSameParty(withoutSameParty(read, date, original), date, openChange)
  // BOOK-019: with a dining time, the most guests seated during this booking's stay (itself included).
  const atSlot = slotLoad(counts[date] ?? {}, booking.bookingTime, hours.tableMinutes)
  if (perSlot !== null && atSlot > perSlot) return { scope: 'slot', time: booking.bookingTime, guests: atSlot, limit: perSlot }
  const period = periodAt(hours, date, booking.bookingTime)
  const atMeal = period ? periodGuests(counts, date, period) : 0
  if (period && perMeal !== null && atMeal > perMeal) return { scope: 'meal', period: periodKey(period), guests: atMeal, limit: perMeal }
  return null
}
