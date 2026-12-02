/**
 * BOOK-022 AC-1, AC-3: PATCH /api/dashboard/bookings/[id]/table runs for real
 * over the in-memory staff store (102's conditions: restaurant in the WHERE,
 * staff-visible rows only, table_label only). Only the session is faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { FakeStaffBookings, staffRow, type StaffRow } from '@/test-utils/fake-staff-booking'
import { DEFAULT_BOOKING_CONFIG, type BookingConfig } from '@/domain/value-objects/booking-config'
import { EMPTY_BOOKING_HOURS } from '@/domain/value-objects/booking-hours'
import type { SetBookingTableDeps } from '@/application/booking/set-booking-table'

const world: { deps: SetBookingTableDeps | null } = { deps: null }

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/application/booking/booking-deps', () => ({ setBookingTableDeps: () => world.deps }))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { PATCH } from '../[id]/table/route'

const A = 'rest-a'
const B = 'rest-b'
const STAFF = '7c0f4a3e-0000-4000-8000-00000000aaaa'
const DATE = '2026-12-10'

let config: BookingConfig
let fake: FakeStaffBookings

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  config = {
    ...structuredClone(DEFAULT_BOOKING_CONFIG),
    mode: 'simple',
    bookingHours: { ...EMPTY_BOOKING_HOURS, intervalMinutes: 30, tableMinutes: 120 },
  }
  fake = new FakeStaffBookings()
  world.deps = { store: fake, settings: { getConfig: async () => config } }
  as('staff')
})

function as(role: string, restaurantId = A) {
  vi.mocked(getTenantContext).mockResolvedValue({ userId: STAFF, restaurantId, role, tenantStatus: 'active' })
}

const seed = (extra: Partial<StaffRow> = {}) => {
  const row = staffRow({ restaurantId: A, bookingDate: DATE, bookingTime: '19:00', ...extra })
  fake.rows.push(row)
  return row
}
const patch = (id: string, body: unknown) =>
  PATCH(new NextRequest(`http://localhost/api/dashboard/bookings/${id}/table`, { method: 'PATCH', body: JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  })

describe('PATCH /api/dashboard/bookings/[id]/table (AC-1)', () => {
  it('sets a trimmed table, returns the booking with it, and sends nothing (no event, version unchanged)', async () => {
    const row = seed()
    const res = await patch(row.id, { table: '  T3 ' })
    expect(res.status).toBe(200)
    expect((await res.json()).booking).toMatchObject({ id: row.id, tableLabel: 'T3' })
    expect(row.tableLabel).toBe('T3')
    expect(row.editVersion).toBe(0)
    expect(fake.events).toEqual([])
  })

  it('changes and clears it (empty string or null)', async () => {
    const row = seed({ tableLabel: 'T3' })
    await patch(row.id, { table: 'Bar 2' })
    expect(row.tableLabel).toBe('Bar 2')
    await patch(row.id, { table: '   ' })
    expect(row.tableLabel).toBeNull()
    await patch(row.id, { table: 'T1' })
    await patch(row.id, { table: null })
    expect(row.tableLabel).toBeNull()
  })

  it('refuses more than 20 characters (400 too_long) and a missing or non-string table (400 invalid); nothing written', async () => {
    const row = seed()
    const long = await patch(row.id, { table: 'x'.repeat(21) })
    expect(long.status).toBe(400)
    expect(await long.json()).toEqual({ error: 'invalid', fields: { table: 'too_long' } })
    expect((await patch(row.id, {})).status).toBe(400)
    expect((await patch(row.id, { table: 5 })).status).toBe(400)
    expect(fake.writes).toEqual([])
    expect((await patch(row.id, { table: 'x'.repeat(20) })).status).toBe(200)
  })

  it('is restaurant-scoped: another restaurant’s booking, an unknown or malformed id, and an unverified or lapsed one are 404', async () => {
    const other = seed({ restaurantId: B })
    const unverified = seed({ status: 'unverified' })
    const lapsed = seed({ status: 'lapsed' })
    const dinerHold = seed({ status: 'awaiting_deposit', source: 'chat' })
    for (const id of [other.id, unverified.id, lapsed.id, dinerHold.id, crypto.randomUUID(), 'nope']) {
      expect((await patch(id, { table: 'T1' })).status).toBe(404)
    }
    expect(other.tableLabel ?? null).toBeNull()
    expect(fake.writes).toEqual([])
  })

  it('a staff-made deposit hold (shown to staff) takes a table', async () => {
    const hold = seed({ status: 'awaiting_deposit', source: 'staff' })
    expect((await patch(hold.id, { table: 'T9' })).status).toBe(200)
  })

  it('any staff role that can edit may; others get 403; no session is the guard’s answer', async () => {
    const row = seed()
    as('admin')
    expect((await patch(row.id, { table: 'T1' })).status).toBe(200)
    as('viewer')
    expect((await patch(row.id, { table: 'T2' })).status).toBe(403)
    vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Unauthorized', 401))
    expect((await patch(row.id, { table: 'T2' })).status).toBe(401)
    expect(row.tableLabel).toBe('T1')
  })

  it('booking mode off refuses it like every staff write (409 booking_off)', async () => {
    const row = seed()
    config = { ...config, mode: 'off' }
    const res = await patch(row.id, { table: 'T1' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'booking_off' })
  })
})

describe('PATCH table: the clash warning (AC-3)', () => {
  it('lists the overlapping same-table bookings and saves nothing; Save anyway (confirmClash) saves', async () => {
    const other = seed({ bookingTime: '18:30', tableLabel: 't3', name: '陳生', partySize: 4 })
    const row = seed({ bookingTime: '19:00' })
    const res = await patch(row.id, { table: 'T3' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ saved: false, clashes: [{ id: other.id, time: '18:30', name: '陳生', partySize: 4, table: 't3' }] })
    expect(row.tableLabel ?? null).toBeNull()
    const anyway = await patch(row.id, { table: 'T3', confirmClash: true })
    expect(anyway.status).toBe(200)
    expect(await anyway.json()).toMatchObject({ saved: true, booking: { id: row.id, tableLabel: 'T3' } })
    expect(row.tableLabel).toBe('T3')
  })

  it('no clash when the stays do not overlap, on another date, or with a cancelled booking', async () => {
    seed({ bookingTime: '21:00', tableLabel: 'T3' })
    seed({ bookingTime: '19:00', tableLabel: 'T3', bookingDate: '2026-12-11' })
    seed({ bookingTime: '19:00', tableLabel: 'T3', status: 'cancelled' })
    const row = seed({ bookingTime: '19:00' })
    expect(await (await patch(row.id, { table: 'T3' })).json()).toMatchObject({ saved: true })
  })

  it('不限: only the same slot clashes', async () => {
    config = { ...config, bookingHours: { ...config.bookingHours!, tableMinutes: null } }
    seed({ bookingTime: '19:30', tableLabel: 'T3' })
    const row = seed({ bookingTime: '19:00' })
    expect(await (await patch(row.id, { table: 'T3' })).json()).toMatchObject({ saved: true })
    const late = seed({ bookingTime: '19:30' })
    expect(await (await patch(late.id, { table: 'T3' })).json()).toMatchObject({ saved: false })
  })

  it('BOOK-020: a special date’s own dining time decides the overlap on that date', async () => {
    seed({ bookingTime: '18:00', tableLabel: 'T3' })
    const row = seed({ bookingTime: '19:00' })
    expect(await (await patch(row.id, { table: 'T3' })).json()).toMatchObject({ saved: false })
    const special = { date: DATE, periods: [{ label: '晚市', first: '18:00', last: '21:00' }], tableMinutes: 60 }
    config = { ...config, bookingHours: { ...config.bookingHours!, special: [special] } as typeof config.bookingHours }
    expect(await (await patch(row.id, { table: 'T3' })).json()).toMatchObject({ saved: true })
  })

  it('another restaurant’s tables never clash (the read is scoped)', async () => {
    seed({ restaurantId: B, bookingTime: '19:00', tableLabel: 'T3' })
    const row = seed()
    expect(await (await patch(row.id, { table: 'T3' })).json()).toMatchObject({ saved: true })
  })

  it('clearing a table never checks for a clash', async () => {
    seed({ tableLabel: 'T3' })
    const row = seed({ tableLabel: 'T3' })
    expect(await (await patch(row.id, { table: '' })).json()).toMatchObject({ saved: true })
    expect(row.tableLabel).toBeNull()
  })
})
