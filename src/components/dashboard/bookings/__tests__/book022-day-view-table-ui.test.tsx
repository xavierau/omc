/**
 * BOOK-022 UI (spec AC-1, AC-2, AC-4–AC-7, UI Feedback States, test ids):
 * the Table on every staff surface, the PATCH answer mapping, the Day view's
 * states and the view wiring. Interactions run in the real-browser walk.
 */
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next-intl', () => ({
  useTranslations: (ns: string) => (key: string, vars?: Record<string, unknown>) =>
    vars ? `${ns}.${key}:${JSON.stringify(vars)}` : `${ns}.${key}`,
  useLocale: () => 'en',
}))

import en from '@/messages/en.json'
import zhHK from '@/messages/zh-HK.json'
import { BookingRow } from '../../booking-row'
import { BookingsTableDesktop } from '../bookings-table-desktop'
import { BookingsTableCards } from '../bookings-table-cards'
import { BookingsToday } from '../bookings-today'
import { BookingsDayView } from '../bookings-day-view'
import { CalendarMonthGrid } from '../calendar-month-grid'
import { BookingsNow } from '../bookings-clock'
import { StaffBookingContext, type StaffBookingActions } from '../use-staff-booking'
import { tableSaveOutcome } from '../staff-booking-api'
import { BOOKINGS_VIEWS, fetchRange, stepSelected } from '../bookings-view-state'
import type { BookingsTodayState } from '../use-bookings-today'
import type { CapacityDayView } from '../use-booking-capacity'
import type { BookingItem } from '@/hooks/use-bookings'

const NOW = new Date('2026-12-10T04:00:00Z')
const DATE = '2026-12-10'
const booking = (over: Partial<BookingItem> = {}): BookingItem => ({
  id: 'b1', restaurantId: 'r', memberId: null, phone: '+85291234567', name: 'Mr Lam', partySize: 4, bookingDate: DATE,
  bookingTime: '19:00', notes: null, status: 'confirmed', declineReason: null, decidedBy: 'u', decidedAt: null, source: 'chat',
  campaignId: null, createdAt: '2026-11-20T00:00:00Z', decisionMessageStatus: null, editVersion: 1, createdBy: null,
  notifyDiner: true, checkedInAt: null, tableLabel: 'T3', ...over,
})
const actions: StaffBookingActions = {
  openNew: vi.fn(), openEdit: vi.fn(), openCancel: vi.fn(), checkIn: vi.fn(async () => {}), checkInBusy: new Set(), checkInRefused: null,
  depositMove: vi.fn(async () => {}), openRefundedElsewhere: vi.fn(), copyDepositLink: vi.fn(async () => {}), depositBusy: new Set(),
  saveTable: vi.fn(async () => ({ kind: 'error' as const })),
}
const rowProps = { busyIds: new Set<string>(), undelivered: new Set<string>(), onDecide: () => {} }
const render = (node: React.ReactNode) =>
  renderToStaticMarkup(<BookingsNow.Provider value={NOW}><StaffBookingContext.Provider value={actions}>{node}</StaffBookingContext.Provider></BookingsNow.Provider>)
const group = (b: BookingItem) => [{ date: b.bookingDate, bookings: [b] }]

const period = (key: string, first: string, last: string, guests: number, limit: number | null, slotLimit: number | null) => ({
  key, label: key, first, last, guests, limit, full: false, stopped: false, stoppedBy: null, stoppedAt: null,
  slots: [first, last].map((time) => ({ time, guests: 2, limit: slotLimit, full: false, load: 2, stopped: false, stoppedBy: null, stoppedAt: null })),
})
const capacity = (periods: ReturnType<typeof period>[], over: Partial<CapacityDayView> = {}): CapacityDayView => ({
  date: DATE, hoursSet: true, full: false, stopped: false, stoppedBy: null, stoppedAt: null, periods, seating: { tableMinutes: 120, arrivals: {} }, tableMinutes: 120, slotMinutes: 30, ...over,
})

describe('Table on the staff surfaces (AC-1, AC-2)', () => {
  it('booking detail row: the table with Change; without one, "Table" to set it', () => {
    const html = render(<ul><BookingRow booking={booking()} busy={false} undelivered={false} onDecide={() => {}} /></ul>)
    expect(html).toContain('data-testid="booking-row-b1-table"')
    expect(html).toContain('>T3<')
    expect(html).toContain('data-testid="booking-row-b1-table-edit"')
    const none = render(<ul><BookingRow booking={booking({ tableLabel: null })} busy={false} undelivered={false} onDecide={() => {}} /></ul>)
    expect(none).not.toContain('data-testid="booking-row-b1-table"')
    expect(none).toContain('data-testid="booking-row-b1-table-edit"')
  })

  it('table view rows (desktop and phone) show the table; Today rows show and edit it', () => {
    for (const html of [
      render(<BookingsTableDesktop groups={group(booking()) as never} today={DATE} {...rowProps} />),
      render(<BookingsTableCards groups={group(booking()) as never} today={DATE} {...rowProps} />),
    ]) expect(html).toContain('data-testid="booking-row-b1-table"')
    const state = { data: { date: DATE, bookings: [booking()], truncated: false }, loading: false, failed: false, query: '', setQuery: () => {}, refetch: async () => {} } as unknown as BookingsTodayState
    for (const isPhone of [false, true]) {
      const today = render(<BookingsToday state={state} sort={{ key: 'time', dir: 'asc' }} onSort={() => {}} onSortChange={() => {}} isPhone={isPhone} busyIds={new Set()} onDecide={() => {}} />)
      expect(today).toContain('data-testid="booking-row-b1-table"')
      expect(today).toContain('data-testid="booking-row-b1-table-edit"')
    }
  })
})

describe('PATCH …/table answers (UI Feedback States)', () => {
  it('maps saved, clash, too long, mode off, gone and failures', () => {
    expect(tableSaveOutcome(200, { saved: true, booking: booking() })).toMatchObject({ kind: 'saved' })
    const clashes = [{ id: 'x', time: '19:00', name: '陳生', partySize: 4, table: 'T3' }]
    expect(tableSaveOutcome(200, { saved: false, clashes })).toEqual({ kind: 'clash', clashes })
    expect(tableSaveOutcome(200, { booking: booking() })).toEqual({ kind: 'error' })
    expect(tableSaveOutcome(400, { error: 'invalid', fields: { table: 'too_long' } })).toEqual({ kind: 'too_long' })
    expect(tableSaveOutcome(409, { error: 'booking_off' })).toEqual({ kind: 'booking_off' })
    expect(tableSaveOutcome(404, {})).toEqual({ kind: 'not_found' })
    expect(tableSaveOutcome(500, null)).toEqual({ kind: 'error' })
    expect(tableSaveOutcome(400, { error: 'invalid', fields: { table: 'invalid' } })).toEqual({ kind: 'error' })
  })
})

describe('Day view (AC-4–AC-7)', () => {
  const lunchDinner = [period('Lunch', '12:00', '14:00', 6, 60, 20), period('Dinner', '18:00', '21:00', 12, null, null)]
  const day = (bookings: BookingItem[], cap: CapacityDayView | null = capacity(lunchDinner)) =>
    render(<BookingsDayView date={DATE} bookings={bookings} capacity={cap} isPhone={false} {...rowProps} />)

  it('bands with the capacity view’s numbers (meal limit "of", slot counts with a per-slot limit), blocks with name, party, status, table', () => {
    const html = day([booking(), booking({ id: 'b2', name: 'Ms Ho', bookingTime: '19:30', tableLabel: null })])
    expect(html).toContain('data-testid="bookings-day-period-Lunch"')
    expect(html).toContain('bookings.capacity.guestsOf:{&quot;guests&quot;:6,&quot;limit&quot;:60}')
    expect(html).toContain('bookings.capacity.guests:{&quot;guests&quot;:12}')
    expect(html).toContain('data-testid="bookings-day-slot-1200-guests"')
    expect(html).not.toContain('data-testid="bookings-day-slot-1800-guests"')
    expect(html).toContain('data-testid="bookings-day-block-b1"')
    expect(html).toContain('data-testid="bookings-day-block-b1-table"')
    expect(html).toContain('data-testid="bookings-day-block-b2"')
    expect(html).toContain('data-testid="bookings-day-gap"')
    expect(html).not.toContain('data-testid="bookings-day-empty"')
  })

  it('period headers sit under the blocks: a block crossing a period start stays whole and clickable (review finding 4)', () => {
    const html = day([booking({ id: 'b9', bookingTime: '16:10', tableLabel: null })])
    const header = html.indexOf('data-testid="bookings-day-period-Dinner"')
    const block = html.indexOf('data-testid="bookings-day-block-b9"')
    expect(header).toBeGreaterThan(-1)
    expect(block).toBeGreaterThan(header)
    const headerTag = html.slice(html.lastIndexOf('<div', header), html.indexOf('>', header))
    expect(headerTag).not.toMatch(/z-\d|pointer-events-none/)
  })

  it('cancelled, declined and no-show are hidden until Show cancelled; the toggle is there', () => {
    const html = day([booking({ status: 'cancelled' }), booking({ id: 'b2', status: 'no_show' }), booking({ id: 'b3', status: 'declined' })])
    expect(html).not.toContain('bookings-day-block-')
    expect(html).toContain('data-testid="bookings-day-empty"')
    expect(html).toContain('data-testid="bookings-day-show-cancelled"')
  })

  it('closed day: "Closed today" and any staff booking still drawn; no hours: no bands, "No bookings yet"', () => {
    const closed = day([booking({ source: 'staff', bookingTime: '16:10' })], capacity([]))
    expect(closed).toContain('data-testid="bookings-day-closed"')
    expect(closed).toContain('data-testid="bookings-day-block-b1"')
    const noHours = day([], capacity([], { hoursSet: false }))
    expect(noHours).not.toContain('bookings-day-closed')
    expect(noHours).toContain('data-testid="bookings-day-empty"')
    expect(noHours).not.toContain('bookings-day-timeline')
  })

  it('capacity still loading: a loading line, no timeline; failed: the error with Retry (review finding 3)', () => {
    const loading = day([booking()], null)
    expect(loading).toContain('data-testid="bookings-day-loading"')
    expect(loading).not.toContain('bookings-day-timeline')
    const failed = render(<BookingsDayView date={DATE} bookings={[booking()]} capacity={null} capacityFailed onRetry={() => {}} isPhone={false} {...rowProps} />)
    expect(failed).toContain('data-testid="bookings-day-error"')
    expect(failed).toContain('common.retry')
    expect(failed).not.toContain('bookings-day-block-')
  })

  it('the summary adds diners’ deposit holds, as the Calendar does (review finding 5)', () => {
    const html = render(<BookingsDayView date={DATE} bookings={[booking()]} capacity={capacity(lunchDinner)} heldGuests={6} isPhone={false} {...rowProps} />)
    expect(html).toContain('bookings.views.guests:{&quot;count&quot;:10}')
  })

  it('no bookings on an open day: the bands with "No bookings yet"', () => {
    const html = day([])
    expect(html).toContain('data-testid="bookings-day-empty"')
    expect(html).toContain('data-testid="bookings-day-period-Dinner"')
  })

  it('the Day view sits next to Calendar, reads one date and steps a day; a month day number opens it', () => {
    expect(BOOKINGS_VIEWS).toEqual(['today', 'calendar', 'day', 'table'])
    expect(fetchRange('day', DATE, 'upcoming', DATE)).toEqual({ from: DATE, to: DATE })
    expect(stepSelected(DATE, 1, false, DATE, true)).toBe('2026-12-11')
    expect(stepSelected('2026-12-01', -1, true, DATE, true)).toBe('2026-11-30')
    const grid = render(<CalendarMonthGrid bookings={[]} selected={DATE} today={DATE} onSelect={() => {}} onOpenDay={() => {}} />)
    expect(grid).toContain(`data-testid="bookings-calendar-day-${DATE}-open"`)
    expect(grid).toContain(`data-testid="bookings-calendar-day-${DATE}"`)
  })
})

describe('i18n: zh-HK and en carry every BOOK-022 key', () => {
  const keys = (o: Record<string, unknown>, p = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]))
  it('bookings.day, bookings.table and the Day view labels', () => {
    for (const ns of ['day', 'table'] as const) {
      expect(keys(zhHK.bookings[ns])).toEqual(keys(en.bookings[ns]))
    }
    for (const k of ['day', 'prevDay', 'nextDay'] as const) {
      expect(en.bookings.views[k]).toBeTruthy()
      expect(zhHK.bookings.views[k]).toBeTruthy()
    }
    expect(en.bookings.table.clash).toBe('{table} is also booked {time} for {name} ({party})')
  })
})
