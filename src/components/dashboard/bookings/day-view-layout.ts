/**
 * BOOK-022 (spec AC-5, AC-6): the Day view's geometry, pure so the rules are
 * testable and 300 bookings lay out in well under the 200 ms budget.
 *
 * - The axis shows the day's meal periods (first booking time to the last
 *   slot's end) and every booking's stay (BOOK-019 `stayOf`: time to time +
 *   dining time, one slot under 不限). Hours outside all of them collapse to a
 *   thin gap; an off-grid booking keeps its own hours open.
 * - Each period gets a header strip above its first minute (its label and
 *   guest total), a line at each slot time.
 * - Overlapping blocks sit side by side: each cluster of transitively
 *   overlapping stays splits its width into as many columns as it needs at
 *   once, and each block takes the first free column.
 */
import { stayOf } from '@/domain/services/seated-guests'
import { fromMinutes, toMinutes } from '@/domain/services/booking-calendar'

export interface DayPeriodInput {
  key: string
  first: string
  last: string
  slotTimes: readonly string[]
}

export interface DayBookingInput {
  id: string
  bookingTime: string
}

export interface DayLayoutInput {
  periods: readonly DayPeriodInput[]
  bookings: readonly DayBookingInput[]
  /** 每枱用餐時間; null = 不限. */
  tableMinutes: number | null
  slotMinutes: number
}

export interface PeriodBand { key: string; top: number; height: number; headerTop: number }
export interface SlotLine { time: string; top: number; periodKey: string }
export interface HourMark { time: string; top: number }
export interface DayGap { top: number }
export interface BlockBox {
  id: string
  top: number
  height: number
  /** Fractions of the block area's width. */
  left: number
  width: number
}

export interface DayLayout {
  height: number
  /** The most blocks side by side anywhere (the block area's minimum width is this many block widths). */
  columns: number
  bands: PeriodBand[]
  slotLines: SlotLine[]
  hourMarks: HourMark[]
  gaps: DayGap[]
  blocks: BlockBox[]
}

export const GAP_PX = 20
export const HEADER_PX = 32
const DAY_END = 24 * 60

/** One slot is at least 40 px tall, so a one-slot block keeps two lines of text. */
export const pxPerMinute = (slotMinutes: number) => Math.max(1.6, 40 / Math.max(1, slotMinutes))

type Range = { start: number; end: number }

const periodRange = (p: DayPeriodInput, slotMinutes: number): Range => ({
  start: toMinutes(p.first),
  end: Math.min(toMinutes(p.last) + slotMinutes, DAY_END),
})

/** Sorted, merged ranges (touching ones join). */
function merge(ranges: Range[]): Range[] {
  const sorted = ranges.filter((r) => r.end > r.start).sort((a, b) => a.start - b.start)
  const out: Range[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end)
    else out.push({ ...r })
  }
  return out
}

interface Segment extends Range {
  top: number
  /** Period starts inside the segment, ascending (each adds a header strip). */
  headers: number[]
}

function segmentsOf(visible: Range[], periodStarts: number[], ppm: number): { segments: Segment[]; gaps: DayGap[]; height: number } {
  const segments: Segment[] = []
  const gaps: DayGap[] = []
  let cursor = 0
  visible.forEach((r, i) => {
    if (i > 0) {
      gaps.push({ top: cursor })
      cursor += GAP_PX
    }
    const headers = periodStarts.filter((m) => m >= r.start && m < r.end).sort((a, b) => a - b)
    segments.push({ ...r, top: cursor, headers })
    cursor += (r.end - r.start) * ppm + headers.length * HEADER_PX
  })
  return { segments, gaps, height: cursor }
}

/**
 * y of `minute` (inside some segment). A period's first minute sits below its header; an `end` edge
 * at that same minute stops above it, so a stay ending as dinner starts never covers dinner's header.
 */
function yOf(segments: Segment[], minute: number, ppm: number, edge: 'start' | 'end' = 'start'): number {
  const seg = segments.find((s) => minute >= s.start && minute <= s.end) ?? segments[segments.length - 1]
  const headers = seg.headers.filter((h) => (edge === 'start' ? h <= minute : h < minute)).length
  return seg.top + (Math.min(Math.max(minute, seg.start), seg.end) - seg.start) * ppm + headers * HEADER_PX
}

/** Side-by-side columns: clusters of overlapping stays, first free column each; `widest` = the most at once. */
function columns(items: Array<{ id: string } & Range>): { byId: Map<string, { col: number; cols: number }>; widest: number } {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end)
  const byId = new Map<string, { col: number; cols: number }>()
  let widest = 0
  let cluster: Array<{ id: string; col: number }> = []
  let clusterEnd = -1
  let colEnds: number[] = []
  const close = () => {
    widest = Math.max(widest, colEnds.length)
    for (const c of cluster) byId.set(c.id, { col: c.col, cols: colEnds.length })
    cluster = []
    colEnds = []
  }
  for (const it of sorted) {
    if (it.start >= clusterEnd) close()
    let col = colEnds.findIndex((end) => end <= it.start)
    if (col === -1) {
      col = colEnds.length
      colEnds.push(it.end)
    } else colEnds[col] = it.end
    cluster.push({ id: it.id, col })
    clusterEnd = Math.max(clusterEnd, it.end)
  }
  close()
  return { byId, widest }
}

/** Whole hours inside the visible ranges but outside every period (the axis labels there). */
function hourMarksOf(visible: Range[], periods: Range[]): number[] {
  const marks: number[] = []
  for (const r of visible) {
    const inPeriod = (m: number) => periods.some((p) => m >= p.start && m < p.end)
    if (!inPeriod(r.start)) marks.push(r.start)
    for (let m = Math.ceil((r.start + 1) / 60) * 60; m < r.end; m += 60) if (!inPeriod(m)) marks.push(m)
  }
  return marks
}

export function dayLayout(input: DayLayoutInput): DayLayout {
  const ppm = pxPerMinute(input.slotMinutes)
  const periods = input.periods.map((p) => ({ p, range: periodRange(p, input.slotMinutes) }))
  const stays = input.bookings.map((b) => ({ id: b.id, ...stayOf(b.bookingTime, input.tableMinutes, input.slotMinutes) }))
  const visible = merge([...periods.map((x) => x.range), ...stays])
  if (visible.length === 0) return { height: 0, columns: 0, bands: [], slotLines: [], hourMarks: [], gaps: [], blocks: [] }
  const { segments, gaps, height } = segmentsOf(visible, periods.map((x) => x.range.start), ppm)
  const y = (m: number) => yOf(segments, m, ppm)
  const yEnd = (m: number) => yOf(segments, m, ppm, 'end')
  const bands = periods.map(({ p, range }) => {
    const top = y(range.start)
    return { key: p.key, top, height: yEnd(range.end) - top, headerTop: top - HEADER_PX }
  })
  const slotLines = periods.flatMap(({ p }) => p.slotTimes.map((time) => ({ time, top: y(toMinutes(time)), periodKey: p.key })))
  const hourMarks = hourMarksOf(visible, periods.map((x) => x.range)).map((m) => ({ time: fromMinutes(m), top: y(m) }))
  const cols = columns(stays)
  const blocks = stays.map((s) => {
    const top = y(s.start)
    const { col, cols: n } = cols.byId.get(s.id) ?? { col: 0, cols: 1 }
    return { id: s.id, top, height: Math.max(yEnd(s.end) - top, 1), left: col / n, width: 1 / n }
  })
  return { height, columns: cols.widest, bands, slotLines, hourMarks, gaps, blocks }
}
