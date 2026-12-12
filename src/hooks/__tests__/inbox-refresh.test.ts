// INBOX-002 W2 r2 AC-F2 (refreshes land in order) and the window half of
// AC-F1 (the open thread refetches at its reply-window boundary), with
// deferred promises and fake timers.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRefreshGate, nextWindowBoundary, refreshLatest, refreshList, scheduleWindowRefetch, WINDOW_BOUNDARY_SLACK_MS, WINDOW_RETRY_MS } from '../inbox-refresh'
import { CLOSING_THRESHOLD_MINUTES, replyWindowUntil, type WindowState } from '@/domain/inbox/reply-window'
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

type Snap = { status: number; tag: string }
const snap = (tag: string): Snap => ({ status: 200, tag })

describe('AC-F2 overlapping thread refreshes: the newer snapshot wins', () => {
  it('two refreshes resolving out of order (newer first) leave the newer one applied', async () => {
    const gate = createRefreshGate()
    const applied: string[] = []
    const older = deferred<Snap>()
    const newer = deferred<Snap>()
    const first = refreshLatest(gate, () => older.promise, (s) => void applied.push(s.tag))
    const second = refreshLatest(gate, () => newer.promise, (s) => void applied.push(s.tag))
    newer.resolve(snap('snapshot-2'))
    await second
    older.resolve(snap('snapshot-1'))
    await first
    expect(applied).toEqual(['snapshot-2'])
  })

  it('in order, both apply (the guard drops only what is older than the newest applied)', async () => {
    const gate = createRefreshGate()
    const applied: string[] = []
    const a = deferred<Snap>()
    const b = deferred<Snap>()
    const first = refreshLatest(gate, () => a.promise, (s) => void applied.push(s.tag))
    const second = refreshLatest(gate, () => b.promise, (s) => void applied.push(s.tag))
    a.resolve(snap('snapshot-1'))
    await first
    b.resolve(snap('snapshot-2'))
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
    scheduleWindowRefetch({ state: 'closing', closesAt }, refetch)
    vi.advanceTimersByTime(30 * 60_000 + WINDOW_BOUNDARY_SLACK_MS - 1)
    expect(refetch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(refetch).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(24 * 3_600_000)
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('an open window → the next boundary is where "closing" starts (the server floors minutes: R1)', () => {
    const closesAt = new Date(NOW + 10 * 3_600_000).toISOString()
    expect(nextWindowBoundary({ state: 'open', closesAt })).toBe(NOW + 10 * 3_600_000 - (CLOSING_THRESHOLD_MINUTES + 1) * 60_000 + 1)
  })

  it('a closed window or no window → nothing scheduled; cancel stops a pending refetch', () => {
    expect(nextWindowBoundary({ state: 'closed', closesAt: null })).toBeNull()
    expect(nextWindowBoundary({ state: 'closed', closesAt: new Date(NOW - 1).toISOString() })).toBeNull()
    const refetch = vi.fn()
    const cancel = scheduleWindowRefetch({ state: 'closing', closesAt: new Date(NOW + 60_000).toISOString() }, refetch)
    cancel()
    vi.advanceTimersByTime(5 * 60_000)
    expect(refetch).not.toHaveBeenCalled()
  })
})

// ---------- W2 r3 (review r2 #1, #2, #6) ----------

const win = (state: WindowState, closesAtMs: number) => ({ state, closesAt: new Date(closesAtMs).toISOString() })
const RETRY_MS = 5_000 // the brief's ceiling, not the constant: the retry must come within it

describe('AC-R1 the window timer follows the server rule and re-arms after every snapshot (W2 r3 R1)', () => {
  const NOW = Date.parse('2026-12-11T06:00:00Z')
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it('(a) a snapshot already "closing" at closesAt-240m30s arms for closesAt (+slack), and the thread refetches there, not before', () => {
    const closesAt = NOW + 240 * 60_000 + 30_000
    expect(replyWindowUntil(new Date(closesAt).toISOString(), new Date(NOW)).state).toBe('closing')
    const refetch = vi.fn()
    scheduleWindowRefetch(win('closing', closesAt), refetch)
    vi.advanceTimersByTime(closesAt - NOW + WINDOW_BOUNDARY_SLACK_MS - 1)
    expect(refetch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('(b) a boundary refetch that comes back unchanged (client clock ahead) re-arms within 5 s instead of going dead', () => {
    const closesAt = NOW + 10 * 3_600_000
    const snapshot = win('open', closesAt) // the server keeps saying "open": its clock is behind ours
    const refetch = vi.fn(() => {
      // what the hook does after every applied snapshot: arm again from it
      scheduleWindowRefetch(snapshot, refetch)
    })
    scheduleWindowRefetch(snapshot, refetch)
    const boundary = nextWindowBoundary(snapshot)!
    vi.advanceTimersByTime(boundary - NOW + WINDOW_BOUNDARY_SLACK_MS)
    expect(refetch).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(RETRY_MS)
    expect(refetch).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(RETRY_MS)
    expect(refetch).toHaveBeenCalledTimes(3)
  })

  it('(b) the same for a "closing" snapshot the server still reports after closesAt on our clock', () => {
    const closesAt = NOW - 2_000
    const refetch = vi.fn()
    scheduleWindowRefetch(win('closing', closesAt), refetch)
    vi.advanceTimersByTime(RETRY_MS)
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('(c) property: the closing boundary is exactly the first instant reply-window.ts reports "closing"', () => {
    for (let k = 0; k < 400; k++) {
      const closesAt = NOW + 5 * 3_600_000 + k * 7_919 + (k % 7) * 131
      const iso = new Date(closesAt).toISOString()
      const b = nextWindowBoundary(win('open', closesAt))!
      expect(replyWindowUntil(iso, new Date(b - 1)).state).toBe('open')
      expect(replyWindowUntil(iso, new Date(b)).state).toBe('closing')
    }
  })

  it('closed or no window → nothing armed', () => {
    expect(nextWindowBoundary({ state: 'closed', closesAt: new Date(NOW + 60_000).toISOString() })).toBeNull()
    expect(nextWindowBoundary({ state: 'closed', closesAt: null })).toBeNull()
    expect(WINDOW_RETRY_MS).toBeLessThanOrEqual(5_000)
  })
})

describe('AC-R2 a failed newer refresh never blocks an older successful one (W2 r3 R2)', () => {
  it('thread: n+1 fails (status 0) and lands first, then n succeeds → n is applied', async () => {
    const gate = createRefreshGate()
    const applied: Array<{ status: number; tag: string }> = []
    const n = deferred<{ status: number; tag: string }>()
    const n1 = deferred<{ status: number; tag: string }>()
    const first = refreshLatest(gate, () => n.promise, (r) => void applied.push(r))
    const second = refreshLatest(gate, () => n1.promise, (r) => void applied.push(r))
    n1.resolve({ status: 0, tag: 'failed' })
    await second
    n.resolve({ status: 200, tag: 'good' })
    await first
    expect(applied.map((r) => r.tag)).toEqual(['failed', 'good'])
    expect(applied.at(-1)).toEqual({ status: 200, tag: 'good' })
  })

  it('thread: a newer success still beats an older one, and an older failure never lands over a newer success', async () => {
    const gate = createRefreshGate()
    const applied: string[] = []
    const n = deferred<{ status: number; tag: string }>()
    const n1 = deferred<{ status: number; tag: string }>()
    const first = refreshLatest(gate, () => n.promise, (r) => void applied.push(r.tag))
    const second = refreshLatest(gate, () => n1.promise, (r) => void applied.push(r.tag))
    n1.resolve({ status: 200, tag: 'new' })
    await second
    n.resolve({ status: 0, tag: 'old-failed' })
    await first
    expect(applied).toEqual(['new'])
  })

  it('list: n+1 fails (status 0) and lands first, then n succeeds → n is applied', async () => {
    const gate = createRefreshGate()
    const applied: Array<[string, number]> = []
    const reads = [deferred<ListWalk>(), deferred<ListWalk>()]
    let i = 0
    const r = { gate, pages: () => 1, load: () => reads[i++].promise, apply: (w: ListWalk) => void applied.push([w.conversations[0].id, w.status]) }
    const first = refreshList(r)
    const second = refreshList(r)
    reads[1].resolve(walk('list-failed', 1, 0))
    await second
    reads[0].resolve(walk('list-good'))
    await first
    expect(applied.at(-1)).toEqual(['list-good', 200])
  })
})
