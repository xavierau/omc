// INBOX-002 W2 r2 AC-F2 (refreshes land in order) and the window half of
// AC-F1 (the open thread refetches at its reply-window boundary), with
// deferred promises and fake timers.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRefreshGate, nextWindowBoundary, refreshLatest, refreshList, scheduleWindowRefetch, WINDOW_BOUNDARY_SLACK_MS } from '../inbox-refresh'
import { CLOSING_THRESHOLD_MINUTES } from '@/domain/inbox/reply-window'
import type { ListWalk } from '../inbox-paging'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const walk = (tag: string, requested = 1, status = 200): ListWalk => ({
  status,
  requested,
  pages: requested,
  nextCursor: null,
  conversations: [{ id: tag } as ListWalk['conversations'][number]],
})

describe('AC-F2 overlapping thread refreshes: the newer snapshot wins', () => {
  it('two refreshes resolving out of order (newer first) leave the newer one applied', async () => {
    const gate = createRefreshGate()
    const applied: string[] = []
    const older = deferred<string>()
    const newer = deferred<string>()
    const first = refreshLatest(gate, () => older.promise, (s) => void applied.push(s))
    const second = refreshLatest(gate, () => newer.promise, (s) => void applied.push(s))
    newer.resolve('snapshot-2')
    await second
    older.resolve('snapshot-1')
    await first
    expect(applied).toEqual(['snapshot-2'])
  })

  it('in order, both apply (the guard drops only what is older than the newest applied)', async () => {
    const gate = createRefreshGate()
    const applied: string[] = []
    const a = deferred<string>()
    const b = deferred<string>()
    const first = refreshLatest(gate, () => a.promise, (s) => void applied.push(s))
    const second = refreshLatest(gate, () => b.promise, (s) => void applied.push(s))
    a.resolve('snapshot-1')
    await first
    b.resolve('snapshot-2')
    await second
    expect(applied).toEqual(['snapshot-1', 'snapshot-2'])
  })
})

describe('AC-F2 overlapping list refreshes', () => {
  it('two refreshes resolving out of order (newer first) leave the newer list applied', async () => {
    const gate = createRefreshGate()
    const applied: string[] = []
    const reads = [deferred<ListWalk>(), deferred<ListWalk>()]
    let i = 0
    const r = { gate, pages: () => 1, load: () => reads[i++].promise, apply: (w: ListWalk) => void applied.push(w.conversations[0].id) }
    const first = refreshList(r)
    const second = refreshList(r)
    reads[1].resolve(walk('list-2'))
    await second
    reads[0].resolve(walk('list-1'))
    await first
    expect(applied).toEqual(['list-2'])
  })

  it('a refresh overtaken by "load more" reads again with the pages loaded now, instead of being discarded', async () => {
    const gate = createRefreshGate()
    const applied: ListWalk[] = []
    let pages = 1
    const requested: number[] = []
    const firstRead = deferred<ListWalk>()
    const load = (n: number) => {
      requested.push(n)
      return requested.length === 1 ? firstRead.promise : Promise.resolve(walk('again', n))
    }
    const run = refreshList({ gate, pages: () => pages, load, apply: (w) => void applied.push(w) })
    pages = 2 // "load more" landed while the first read ran
    firstRead.resolve(walk('stale', 1))
    await run
    expect(requested).toEqual([1, 2])
    expect(applied.map((w) => [w.conversations[0].id, w.requested])).toEqual([['again', 2]])
  })

  it('an error answer is applied as is (no re-read), so the error state still shows', async () => {
    const gate = createRefreshGate()
    const applied: number[] = []
    let pages = 1
    const load = vi.fn(async () => {
      pages = 2
      return walk('x', 1, 503)
    })
    await refreshList({ gate, pages: () => pages, load, apply: (w) => void applied.push(w.status) })
    expect(load).toHaveBeenCalledTimes(1)
    expect(applied).toEqual([503])
  })
})

describe('AC-F1 the open thread refetches at its reply-window boundary, signal or not', () => {
  const NOW = Date.parse('2026-12-11T06:00:00Z')
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it('a window closing in 30 min (already "closing") → one refetch just after it closes, none before', () => {
    const refetch = vi.fn()
    const closesAt = new Date(NOW + 30 * 60_000).toISOString()
    scheduleWindowRefetch({ closesAt }, refetch)
    vi.advanceTimersByTime(30 * 60_000 + WINDOW_BOUNDARY_SLACK_MS - 1)
    expect(refetch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(refetch).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(24 * 3_600_000)
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('an open window → the next boundary is where "closing" starts', () => {
    const closesAt = new Date(NOW + 10 * 3_600_000).toISOString()
    expect(nextWindowBoundary({ closesAt }, NOW)).toBe(NOW + 10 * 3_600_000 - CLOSING_THRESHOLD_MINUTES * 60_000)
  })

  it('a closed window or no window → nothing scheduled; cancel stops a pending refetch', () => {
    expect(nextWindowBoundary({ closesAt: null }, NOW)).toBeNull()
    expect(nextWindowBoundary({ closesAt: new Date(NOW - 1).toISOString() }, NOW)).toBeNull()
    const refetch = vi.fn()
    const cancel = scheduleWindowRefetch({ closesAt: new Date(NOW + 60_000).toISOString() }, refetch)
    cancel()
    vi.advanceTimersByTime(5 * 60_000)
    expect(refetch).not.toHaveBeenCalled()
  })
})
