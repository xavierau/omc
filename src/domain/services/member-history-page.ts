/**
 * MEM-005: keyset paging over several history streams merged in memory.
 *
 * Total order: (at DESC, kind DESC, id DESC), compared as plain strings.
 * `at` is canonical (fixed-width UTC, microseconds), so string order is time
 * order and matches Postgres to the microsecond (a JS Date keeps only ms).
 * Each stream is one kind read from one timestamp column; cursorBound says
 * which of its rows come after a cursor, so every stream can be queried with
 * its own ORDER BY ts DESC, id DESC LIMIT n and the merge loses nothing.
 */
import {
  HISTORY_KINDS,
  type HistoryCursor,
  type HistoryItem,
  type HistoryKind,
  type MemberHistoryPage,
} from '@/domain/entities/member-history'

export type CursorBound =
  | { op: 'none' }
  | { op: 'lte'; at: string }
  | { op: 'lt'; at: string }
  | { op: 'tie'; at: string; id: string }

const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/
const CANONICAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const SEPARATOR = '|'

/** PostgREST timestamptz text → 2026-12-12T03:04:05.123456Z, or null when it is not one. */
export function canonicalTimestamp(raw: string): string | null {
  const m = TIMESTAMP.exec(raw)
  if (!m) return null
  const [, wholeSeconds, fraction = '', zone] = m
  const ms = Date.parse(`${wholeSeconds}${zone}`)
  if (Number.isNaN(ms)) return null
  return `${new Date(ms).toISOString().slice(0, 19)}.${fraction.padEnd(6, '0')}Z`
}

export function encodeCursor(c: HistoryCursor): string {
  return [c.at, c.kind, c.id].join(SEPARATOR)
}

function isKind(v: string): v is HistoryKind {
  return (HISTORY_KINDS as readonly string[]).includes(v)
}

/** Null for anything that is not a cursor this service wrote. */
export function parseCursor(raw: string): HistoryCursor | null {
  const parts = raw.split(SEPARATOR)
  if (parts.length !== 3) return null
  const [at, kind, id] = parts
  if (!CANONICAL.test(at) || canonicalTimestamp(at) !== at) return null
  if (!isKind(kind) || !UUID.test(id)) return null
  return { at, kind, id }
}

/** Which rows of a `kind` stream come strictly after the cursor in the total order. */
export function cursorBound(kind: HistoryKind, c: HistoryCursor | null): CursorBound {
  if (!c) return { op: 'none' }
  if (kind < c.kind) return { op: 'lte', at: c.at }
  if (kind > c.kind) return { op: 'lt', at: c.at }
  return { op: 'tie', at: c.at, id: c.id }
}

function compareDesc(a: HistoryItem, b: HistoryItem): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1
  if (a.kind !== b.kind) return a.kind < b.kind ? 1 : -1
  if (a.id !== b.id) return a.id < b.id ? 1 : -1
  return 0
}

/**
 * Each stream holds its next rows after the cursor (up to limit + 1). More
 * merged rows than `limit` means a next page exists; its cursor is the last
 * item returned. Rows a stream returns twice (a split query) count once.
 */
export function mergeHistoryPage(streams: HistoryItem[][], limit: number): MemberHistoryPage {
  const seen = new Set<string>()
  const merged = streams.flat().filter((i) => {
    const key = `${i.kind}${SEPARATOR}${i.id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  merged.sort(compareDesc)
  const items = merged.slice(0, limit)
  const last = items[items.length - 1]
  const nextCursor = merged.length > limit && last ? encodeCursor({ at: last.at, kind: last.kind, id: last.id }) : null
  return { items, nextCursor }
}
