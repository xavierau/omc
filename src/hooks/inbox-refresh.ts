/**
 * INBOX-002 W2 r2 (review F1, F2): when a refetch of the list or the open
 * thread may land, kept pure so the rules are tested with deferred promises
 * and fake timers.
 *
 *   - F2: refreshes overlap (a live cue, the safety refetch, a send). Each one
 *     takes a sequence number; a response older than the newest one already
 *     applied is dropped, so an old snapshot never overwrites a newer one.
 *   - F2: a list refresh that read fewer pages than are loaded now (a "load
 *     more" landed while it ran) reads again instead of being discarded.
 *   - F1: the open thread refetches when its reply window changes state
 *     (open → closing, closing → closed), even if no signal says so.
 *   - W2 r3 R2: only a successful answer (status 200) advances what counts as
 *     applied, so a failed newer refresh never blocks an older good one.
 *   - W2 r3 R1: the boundary follows the server's rule (reply-window.ts) and
 *     the state the server reported; the hook arms again after every applied
 *     snapshot, and a boundary already passed on our clock (the server still
 *     reports the old state: our clock is ahead) retries after WINDOW_RETRY_MS.
 */
import { closingStartsAtMs, type ReplyWindow } from '@/domain/inbox/reply-window'
import type { ListWalk } from './inbox-paging'

export interface RefreshGate {
  /** The number of a refresh that starts now. */
  issue: () => number
  /** True when refresh `n` may be applied (nothing newer succeeded); records it as applied only when `ok` (R2). */
  accept: (n: number, ok: boolean) => boolean
}

export function createRefreshGate(): RefreshGate {
  let issued = 0
  let applied = 0
  return {
    issue: () => ++issued,
    accept(n, ok) {
      if (n < applied) return false
      if (ok) applied = n
      return true
    },
  }
}

/** Loads, then applies only if no newer refresh succeeded meanwhile. */
export async function refreshLatest<T extends { status: number }>(gate: RefreshGate, load: () => Promise<T>, apply: (result: T) => void): Promise<void> {
  const n = gate.issue()
  const result = await load()
  if (gate.accept(n, result.status === 200)) apply(result)
}

export interface ListRefresh {
  gate: RefreshGate
  /** How many pages are loaded right now. */
  pages: () => number
  load: (requested: number) => Promise<ListWalk>
  apply: (walk: ListWalk) => void
}

/** At most this many reads per list refresh when "load more" keeps landing meanwhile. */
export const LIST_REFRESH_ATTEMPTS = 3

export async function refreshList(r: ListRefresh, attempts = LIST_REFRESH_ATTEMPTS): Promise<void> {
  const n = r.gate.issue()
  const requested = r.pages()
  const walk = await r.load(requested)
  if (walk.status === 200 && r.pages() !== requested && attempts > 1) return refreshList(r, attempts - 1)
  if (r.gate.accept(n, walk.status === 200)) r.apply(walk)
}

/** Late by this much, so the server's clock has passed the boundary too. */
export const WINDOW_BOUNDARY_SLACK_MS = 1_000
/** R1: the boundary has passed on our clock but the server still reports the old state; ask again this soon. */
export const WINDOW_RETRY_MS = 5_000

type WindowSnapshot = Pick<ReplyWindow, 'closesAt' | 'state'>

/** The moment the reported state ends (open → closing starts, closing → it closes), or null when it never changes. */
export function nextWindowBoundary(window: WindowSnapshot): number | null {
  if (!window.closesAt || window.state === 'closed') return null
  const closesAt = Date.parse(window.closesAt)
  return window.state === 'closing' ? closesAt : closingStartsAtMs(closesAt)
}

/** Runs `refetch` once just after the window's next boundary (or soon, when it already passed); returns the cancel function. */
export function scheduleWindowRefetch(window: WindowSnapshot, refetch: () => void, nowMs = Date.now()): () => void {
  const at = nextWindowBoundary(window)
  if (at === null) return () => undefined
  const due = at + WINDOW_BOUNDARY_SLACK_MS - nowMs
  const timer = setTimeout(refetch, due > 0 ? due : WINDOW_RETRY_MS)
  return () => clearTimeout(timer)
}
