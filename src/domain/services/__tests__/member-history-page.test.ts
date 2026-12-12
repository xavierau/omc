import { describe, it, expect } from 'vitest'
import {
  canonicalTimestamp,
  cursorBound,
  encodeCursor,
  mergeHistoryPage,
  parseCursor,
  type CursorBound,
} from '@/domain/services/member-history-page'
import { HISTORY_KINDS, type HistoryCursor, type HistoryItem, type HistoryKind } from '@/domain/entities/member-history'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function item(kind: HistoryKind, n: number, at: string): HistoryItem {
  return { id: ID(n), at, eventType: 'join', detail: {}, kind } as HistoryItem
}

/**
 * An in-memory store per kind that answers a page the way the Supabase adapter
 * does: rows strictly after the cursor by the bound for its kind, ordered by
 * (at DESC, id DESC), at most `take` rows.
 */
function readStream(rows: HistoryItem[], bound: CursorBound, take: number): HistoryItem[] {
  const keep = rows.filter((r) => {
    if (bound.op === 'none') return true
    if (bound.op === 'lte') return r.at <= bound.at
    if (bound.op === 'lt') return r.at < bound.at
    return r.at < bound.at || (r.at === bound.at && r.id < bound.id)
  })
  keep.sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1))
  return keep.slice(0, take)
}

function pageThrough(all: HistoryItem[], limit: number): HistoryItem[][] {
  const byKind = new Map<HistoryKind, HistoryItem[]>()
  for (const i of all) byKind.set(i.kind, [...(byKind.get(i.kind) ?? []), i])
  const pages: HistoryItem[][] = []
  let before: string | null = null
  for (let guard = 0; guard < 1000; guard++) {
    const cursor: HistoryCursor | null = before ? parseCursor(before) : null
    const streams = [...byKind.entries()].map(([kind, rows]) => readStream(rows, cursorBound(kind, cursor), limit + 1))
    const page = mergeHistoryPage(streams, limit)
    pages.push(page.items)
    if (!page.nextCursor) return pages
    before = page.nextCursor
  }
  throw new Error('did not terminate')
}

function sortedDesc(all: HistoryItem[]): string[] {
  return all
    .map((i) => `${i.at}|${i.kind}|${i.id}`)
    .sort()
    .reverse()
}

const key = (i: HistoryItem) => `${i.at}|${i.kind}|${i.id}`

const T = (s: string) => `2026-12-12T03:04:${s}Z`

describe('canonicalTimestamp', () => {
  it('normalises PostgREST timestamps to fixed-width UTC microseconds', () => {
    expect(canonicalTimestamp('2026-12-12T03:04:05.123456+00:00')).toBe('2026-12-12T03:04:05.123456Z')
    expect(canonicalTimestamp('2026-12-12T03:04:05+00:00')).toBe('2026-12-12T03:04:05.000000Z')
    expect(canonicalTimestamp('2026-12-12T03:04:05.12+00:00')).toBe('2026-12-12T03:04:05.120000Z')
    expect(canonicalTimestamp('2026-12-12T11:04:05.5+08:00')).toBe('2026-12-12T03:04:05.500000Z')
    expect(canonicalTimestamp('2026-12-12T03:04:05.123Z')).toBe('2026-12-12T03:04:05.123000Z')
  })

  it('keeps two rows 1 microsecond apart in order', () => {
    const a = canonicalTimestamp('2026-12-12T03:04:05.000001+00:00')!
    const b = canonicalTimestamp('2026-12-12T03:04:05.000002+00:00')!
    expect(a < b).toBe(true)
  })

  it('answers null for anything that is not a timestamp', () => {
    expect(canonicalTimestamp('yesterday')).toBeNull()
    expect(canonicalTimestamp('')).toBeNull()
    expect(canonicalTimestamp('2026-13-45T99:00:00Z')).toBeNull()
  })
})

describe('cursor encoding', () => {
  it('round-trips a cursor', () => {
    const c: HistoryCursor = { at: '2026-12-12T03:04:05.000001Z', kind: 'booking_decided', id: ID(7) }
    expect(parseCursor(encodeCursor(c))).toEqual(c)
  })

  it.each([
    ['garbage'],
    [''],
    ['2026-12-12T03:04:05.000001Z|unknown_kind|' + ID(1)],
    ['2026-12-12T03:04:05.000001Z|event|not-a-uuid'],
    ['2026-12-12 03:04:05|event|' + ID(1)],
    ['2026-12-12T03:04:05Z|event|' + ID(1)],
    ['2026-12-12T03:04:05.000001Z|event|' + ID(1) + '|extra'],
  ])('rejects %s', (raw) => {
    expect(parseCursor(raw)).toBeNull()
  })
})

describe('cursorBound', () => {
  const c: HistoryCursor = { at: T('05.000000'), kind: 'event', id: ID(5) }
  it('has no bound on the first page', () => {
    expect(cursorBound('event', null)).toEqual({ op: 'none' })
  })
  it('includes the cursor timestamp for kinds that sort before the cursor kind', () => {
    expect(cursorBound('consent_granted', c)).toEqual({ op: 'lte', at: c.at })
  })
  it('excludes the cursor timestamp for kinds that sort after the cursor kind', () => {
    expect(cursorBound('message', c)).toEqual({ op: 'lt', at: c.at })
  })
  it('breaks the tie by id within the cursor kind', () => {
    expect(cursorBound('event', c)).toEqual({ op: 'tie', at: c.at, id: c.id })
  })
})

describe('mergeHistoryPage', () => {
  it('orders newest first, then by kind and id descending', () => {
    const page = mergeHistoryPage(
      [
        [item('event', 1, T('01.000000'))],
        [item('message', 2, T('02.000000')), item('message', 3, T('01.000000'))],
      ],
      10
    )
    expect(page.items.map(key)).toEqual([
      `${T('02.000000')}|message|${ID(2)}`,
      `${T('01.000000')}|message|${ID(3)}`,
      `${T('01.000000')}|event|${ID(1)}`,
    ])
    expect(page.nextCursor).toBeNull()
  })

  it('honours the limit and points the cursor at the last item returned', () => {
    const rows = [1, 2, 3, 4].map((n) => item('event', n, T(`0${n}.000000`)))
    const page = mergeHistoryPage([rows.reverse().slice(0, 3)], 2)
    expect(page.items).toHaveLength(2)
    expect(parseCursor(page.nextCursor!)).toEqual({ at: T('03.000000'), kind: 'event', id: ID(3) })
  })

  it('has no next page when exactly `limit` items exist', () => {
    const page = mergeHistoryPage([[item('event', 1, T('01.000000'))], [item('message', 2, T('01.000000'))]], 2)
    expect(page.items).toHaveLength(2)
    expect(page.nextCursor).toBeNull()
  })

  it('splits same-timestamp ties across sources over pages without loss or duplication', () => {
    const at = T('05.000000')
    const all = HISTORY_KINDS.flatMap((kind, k) => [1, 2, 3].map((n) => item(kind, k * 10 + n, at)))
    for (const limit of [1, 2, 3, 4, 7, 29, 30, 31]) {
      const pages = pageThrough(all, limit)
      const flat = pages.flat()
      expect(flat.map(key)).toEqual(sortedDesc(all))
      expect(new Set(flat.map(key)).size).toBe(all.length)
      pages.slice(0, -1).forEach((p) => expect(p).toHaveLength(limit))
    }
  })

  it('exhausts each source independently (one long source, one short, one empty)', () => {
    const long = Array.from({ length: 23 }, (_, n) => item('message', n + 1, T(`${String(10 + (n % 5)).padStart(2, '0')}.000000`)))
    const short = [item('consent_granted', 100, T('12.000000')), item('consent_granted', 101, T('59.000000'))]
    const all = [...long, ...short]
    const pages = pageThrough(all, 5)
    expect(pages.flat().map(key)).toEqual(sortedDesc(all))
    expect(pages.map((p) => p.length)).toEqual([5, 5, 5, 5, 5])
  })

  it('pages randomised collisions (1 µs apart and equal) without loss or duplication', () => {
    let seed = 42
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    const stamps = ['05.000000', '05.000001', '05.000002', '06.000000'].map(T)
    for (let round = 0; round < 25; round++) {
      const all = Array.from({ length: 40 }, (_, n) =>
        item(HISTORY_KINDS[Math.floor(rand() * HISTORY_KINDS.length)], n + 1, stamps[Math.floor(rand() * stamps.length)])
      )
      const limit = 1 + Math.floor(rand() * 9)
      const flat = pageThrough(all, limit).flat()
      expect(flat.map(key)).toEqual(sortedDesc(all))
    }
  })
})
