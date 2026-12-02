// BOOK-019 review finding 6: /b slot-list cost, d = 180 vs 不限 (same file with tableMinutes null). Run: npx tsx --tsconfig tsconfig.json <this file>
import { EMPTY_BOOKING_HOURS, type BookingHours } from '@/domain/value-objects/booking-hours'
import { resolveBookingLink } from '@/application/booking/resolve-booking-link'
import { largestParty } from '@/domain/services/booking-room'
const p = [{ label: 'L', first: '11:00', last: '15:00' }, { label: 'D', first: '17:00', last: '22:45' }]
const TM = (process.env.TM === 'null' ? null : 180) as 180 | null
const hours: BookingHours = { ...EMPTY_BOOKING_HOURS, scheduleEnabled: true, weekly: { mon: p, tue: p, wed: p, thu: p, fri: p, sat: p, sun: p }, intervalMinutes: 15, aheadDays: 90, noticeHours: 0, tableMinutes: TM, limits: { perSlot: 60, perMeal: null } }
const counts: Record<string, Record<string, number>> = {}
const day0 = new Date('2026-12-02T00:00:00Z')
for (let i = 0; i < 90; i++) {
  const d = new Date(day0.getTime() + i * 864e5).toISOString().slice(0, 10)
  counts[d] = {}
  for (let k = 0; k < 40; k++) { const m = 11 * 60 + k * 15 + (k % 3); counts[d][`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`] = 2 }
}
const room = { counts, stops: [] }
const t0 = performance.now()
let n = 0
for (const d of Object.keys(counts)) for (const time of Object.keys(counts[d])) {
  // review finding 6: the /b slot list now asks largestParty once per slot (was a 6-step binary search over fitsFor)
  n += largestParty(hours, room, d, time, 20)
}
console.log('90 days x 40 slots, largestParty once per slot, 40 booking times/day:', Math.round(performance.now() - t0), 'ms', n)
void resolveBookingLink
