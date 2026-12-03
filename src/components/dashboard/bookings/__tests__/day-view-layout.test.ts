/**
 * BOOK-022 AC-5, AC-6 and the plan's budget: the Day view's geometry.
 */
import { describe, expect, it } from 'vitest'
import { dayLayout, GAP_PX, HEADER_PX, pxPerMinute, type DayLayoutInput } from '../day-view-layout'

const lunch = { key: 'Lunch', first: '12:00', last: '14:00', slotTimes: ['12:00', '12:30', '13:00', '13:30', '14:00'] }
const dinner = { key: 'Dinner', first: '18:00', last: '21:00', slotTimes: ['18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00'] }
const PPM = pxPerMinute(30)
const input = (over: Partial<DayLayoutInput> = {}): DayLayoutInput => ({ periods: [lunch, dinner], bookings: [], tableMinutes: 120, slotMinutes: 30, ...over })
const box = (l: ReturnType<typeof dayLayout>, id: string) => l.blocks.find((b) => b.id === id)!

describe('dayLayout: periods as bands, collapsed gaps (AC-5)', () => {
  it('lunch and dinner are two bands with a header each, the afternoon collapses to one gap', () => {
    const l = dayLayout(input())
    expect(l.gaps).toHaveLength(1)
    const [lb, db] = l.bands
    // Lunch: 12:00 to the end of the 14:00 slot, 150 minutes.
    expect(lb).toMatchObject({ key: 'Lunch', top: HEADER_PX, headerTop: 0, height: 150 * PPM })
    expect(l.gaps[0].top).toBe(HEADER_PX + 150 * PPM)
    expect(db.headerTop).toBe(l.gaps[0].top + GAP_PX)
    expect(db.height).toBe(210 * PPM)
    expect(l.height).toBe(db.top + db.height)
    expect(l.slotLines.filter((s) => s.periodKey === 'Dinner').map((s) => s.time)).toEqual(dinner.slotTimes)
    expect(l.slotLines.find((s) => s.time === '18:30')!.top).toBe(db.top + 30 * PPM)
    expect(l.hourMarks).toEqual([])
  })

  it('an off-grid staff booking keeps its own hours open (the gap shrinks, its hours are labelled)', () => {
    const l = dayLayout(input({ bookings: [{ id: 'x', bookingTime: '16:10' }] }))
    // 16:10–18:10 joins dinner into one visible run: still one gap (14:30–16:10).
    expect(l.gaps).toHaveLength(1)
    expect(l.hourMarks.map((m) => m.time)).toEqual(['16:10', '17:00'])
    const x = box(l, 'x')
    const db = l.bands[1]
    expect(x.top).toBeLessThan(db.top)
    // The block spans 120 minutes plus dinner's header strip it crosses.
    expect(x.height).toBe(120 * PPM + HEADER_PX)
  })

  it('no periods (closed, or no hours) and no bookings: nothing to draw', () => {
    expect(dayLayout(input({ periods: [] })).height).toBe(0)
  })

  it('closed with a staff booking: just that booking’s hours', () => {
    const l = dayLayout(input({ periods: [], bookings: [{ id: 'a', bookingTime: '19:00' }] }))
    expect(l.bands).toEqual([])
    expect(l.height).toBe(120 * PPM)
    expect(l.hourMarks.map((m) => m.time)).toEqual(['19:00', '20:00'])
  })
})

describe('dayLayout: blocks (AC-6)', () => {
  it('a block runs from its time to time + dining time; under 不限 it is one slot tall', () => {
    const withTime = dayLayout(input({ bookings: [{ id: 'a', bookingTime: '19:00' }] }))
    expect(box(withTime, 'a').height).toBe(120 * PPM)
    const unlimited = dayLayout(input({ tableMinutes: null, bookings: [{ id: 'a', bookingTime: '19:00' }] }))
    expect(box(unlimited, 'a').height).toBe(30 * PPM)
    expect(box(unlimited, 'a').top).toBe(unlimited.slotLines.find((s) => s.time === '19:00')!.top)
  })

  it('overlapping blocks sit side by side; a later one reuses a freed column', () => {
    const l = dayLayout(input({
      bookings: [
        { id: 'a', bookingTime: '19:00' },
        { id: 'b', bookingTime: '19:00' },
        { id: 'c', bookingTime: '20:30' },
        { id: 'd', bookingTime: '21:00' },
        { id: 'lunch', bookingTime: '12:00' },
      ],
    }))
    expect([box(l, 'a'), box(l, 'b'), box(l, 'c'), box(l, 'd')].map((b) => [b.left, b.width])).toEqual([
      [0, 1 / 3], [1 / 3, 1 / 3], [2 / 3, 1 / 3], [0, 1 / 3],
    ])
    expect(box(l, 'lunch')).toMatchObject({ left: 0, width: 1 })
  })

  it('back-to-back stays do not overlap', () => {
    const l = dayLayout(input({ bookings: [{ id: 'a', bookingTime: '18:00' }, { id: 'b', bookingTime: '20:00' }] }))
    expect(box(l, 'a').width).toBe(1)
    expect(box(l, 'b').width).toBe(1)
    expect(box(l, 'a').top + box(l, 'a').height).toBe(box(l, 'b').top)
  })

  it('a stay is capped at 24:00', () => {
    const l = dayLayout(input({ periods: [], bookings: [{ id: 'a', bookingTime: '23:00' }] }))
    expect(box(l, 'a').height).toBe(60 * PPM)
  })

  it('lays out 300 bookings well inside the 200 ms budget', () => {
    const bookings = Array.from({ length: 300 }, (_, i) => ({ id: `b${i}`, bookingTime: i % 2 ? `${18 + (i % 4)}:${i % 3 ? '00' : '30'}` : `12:${i % 4 ? '00' : '30'}` }))
    const t0 = performance.now()
    const l = dayLayout(input({ bookings }))
    const ms = performance.now() - t0
    expect(l.blocks).toHaveLength(300)
    expect(ms).toBeLessThan(50)
  })
})
