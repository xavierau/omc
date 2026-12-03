/**
 * BOOK-022 AC-1 (the table value) and AC-3 (the clash rule).
 */
import { describe, expect, it } from 'vitest'
import { parseTableLabel, sameTable, tableClash, type TableBooking } from '../booking-table'
import { stayOf } from '../seated-guests'

const D = '2026-12-10'
let seq = 0
function b(time: string, table: string | null, over: Partial<TableBooking> = {}): TableBooking {
  seq += 1
  return { id: `b${seq}`, bookingDate: D, bookingTime: time, status: 'confirmed', name: `Guest ${seq}`, partySize: 4, tableLabel: table, replacesBookingId: null, ...over }
}
const me = (time: string, over: Partial<TableBooking> = {}) => b(time, null, { id: 'me', ...over })
const DINING_120 = { tableMinutes: 120, slotMinutes: 30 }
const UNLIMITED = { tableMinutes: null, slotMinutes: 30 }

describe('parseTableLabel (AC-1)', () => {
  it('trims, clears on empty or null, and allows exactly 20 characters', () => {
    expect(parseTableLabel('  T3 ')).toEqual({ ok: true, value: 'T3' })
    expect(parseTableLabel('   ')).toEqual({ ok: true, value: null })
    expect(parseTableLabel('')).toEqual({ ok: true, value: null })
    expect(parseTableLabel(null)).toEqual({ ok: true, value: null })
    expect(parseTableLabel('x'.repeat(20))).toEqual({ ok: true, value: 'x'.repeat(20) })
    expect(parseTableLabel(` ${'x'.repeat(20)} `)).toEqual({ ok: true, value: 'x'.repeat(20) })
  })

  it('refuses 21 characters (counted as characters, as Postgres char_length) and non-strings', () => {
    expect(parseTableLabel('x'.repeat(21))).toEqual({ ok: false, error: 'too_long' })
    expect(parseTableLabel('窗'.repeat(20))).toEqual({ ok: true, value: '窗'.repeat(20) })
    expect(parseTableLabel('窗'.repeat(21))).toEqual({ ok: false, error: 'too_long' })
    expect(parseTableLabel(3)).toEqual({ ok: false, error: 'invalid' })
    expect(parseTableLabel(undefined)).toEqual({ ok: false, error: 'invalid' })
  })
})

describe('sameTable (AC-3)', () => {
  it('compares trimmed and case-insensitive; "T1+T2" as written', () => {
    expect(sameTable(' t3', 'T3 ')).toBe(true)
    expect(sameTable('Bar 2', 'bar 2')).toBe(true)
    expect(sameTable('T1+T2', 'T1')).toBe(false)
    expect(sameTable('T1+T2', 't1+t2')).toBe(true)
    expect(sameTable('T1+T2', 'T1 + T2')).toBe(false)
    expect(sameTable(null, 'T1')).toBe(false)
  })
})

describe('tableClash (AC-3)', () => {
  it('with a dining time, an overlapping stay on the same table clashes; a touching one does not', () => {
    const at18 = b('18:00', 'T3')
    const at1930 = b('19:30', 't3 ')
    const at21 = b('21:00', 'T3')
    // me 19:00–21:00 overlaps 18:00–20:00 and 19:30–21:30; 21:00 starts as me ends.
    expect(tableClash([at18, at1930, at21], me('19:00'), 'T3', DINING_120).map((x) => x.id)).toEqual([at18.id, at1930.id])
  })

  it('不限: the stay is one slot, so only the same slot clashes', () => {
    const same = b('19:00', 'T3')
    const next = b('19:30', 'T3')
    const before = b('18:45', 'T3')
    expect(tableClash([same, next, before], me('19:00'), 'T3', UNLIMITED).map((x) => x.id)).toEqual([before.id, same.id])
  })

  it('only the same table, as written', () => {
    const combined = b('19:00', 'T1+T2')
    const t1 = b('19:00', 'T1')
    expect(tableClash([combined, t1], me('19:00'), 'T1', DINING_120).map((x) => x.id)).toEqual([t1.id])
    expect(tableClash([combined, t1], me('19:00'), 'T1+T2', DINING_120).map((x) => x.id)).toEqual([combined.id])
  })

  it('ignores bookings that are not counted, other dates and the booking itself', () => {
    const others = [
      b('19:00', 'T3', { status: 'cancelled' }),
      b('19:00', 'T3', { status: 'declined' }),
      b('19:00', 'T3', { status: 'no_show' }),
      b('19:00', 'T3', { status: 'lapsed' }),
      b('19:00', 'T3', { status: 'unverified' }),
      b('19:00', 'T3', { bookingDate: '2026-12-11' }),
      b('19:00', 'T3', { id: 'me' }),
    ]
    expect(tableClash(others, me('19:00'), 'T3', DINING_120)).toEqual([])
  })

  it('pending and awaiting_deposit count like confirmed', () => {
    const pending = b('19:00', 'T3', { status: 'pending' })
    const awaiting = b('19:30', 'T3', { status: 'awaiting_deposit' })
    expect(tableClash([pending, awaiting], me('19:00'), 'T3', DINING_120)).toHaveLength(2)
  })

  it('a booking and its change request are one party (review finding 2): never a clash either way', () => {
    const original = b('19:00', 'T3')
    const change = b('19:30', 'T3', { status: 'pending', replacesBookingId: original.id })
    expect(tableClash([original], change, 'T3', DINING_120)).toEqual([])
    expect(tableClash([change], original, 'T3', DINING_120)).toEqual([])
    const stranger = b('19:15', 'T3')
    expect(tableClash([original, stranger], change, 'T3', DINING_120).map((x) => x.id)).toEqual([stranger.id])
  })

  it('no clash when the table is cleared or the booking itself is not counted', () => {
    const other = b('19:00', 'T3')
    expect(tableClash([other], me('19:00'), null, DINING_120)).toEqual([])
    expect(tableClash([other], me('19:00', { status: 'cancelled' }), 'T3', DINING_120)).toEqual([])
  })

  it('a stay ends at 24:00 (BOOK-019): nothing carries past midnight', () => {
    expect(stayOf('23:00', 120, 30)).toEqual({ start: 23 * 60, end: 24 * 60 })
    expect(stayOf('19:00', null, 15)).toEqual({ start: 19 * 60, end: 19 * 60 + 15 })
  })
})
