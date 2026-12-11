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
 */
import { CLOSING_THRESHOLD_MINUTES, type ReplyWindow } from '@/domain/inbox/reply-window'
import type { ListWalk } from './inbox-paging'

export interface RefreshGate {
  /** The number of a refresh that starts now. */
  issue: () => number
  /** True when refresh `n` may be applied (nothing newer was), and records it as applied. */
  accept: (n: number) => boolean
}

export function createRefreshGate(): RefreshGate {
  let issued = 0
  let applied = 0
  return {
    issue: () => ++issued,
    accept(n) {
      if (n < applied) return false
      applied = n
      return true
    },
  }
}

/** Loads, then applies only if no newer refresh was applied meanwhile. */
export async function refreshLatest<T>(gate: RefreshGate, load: () => Promise<T>, apply: (result: T) => void): Promise<void> {
  const n = gate.issue()
  const result = await load()
  if (gate.accept(n)) apply(result)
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
  if (r.gate.accept(n)) r.apply(walk)
}

/** Late by this much, so the server's clock has passed the boundary too. */
export const WINDOW_BOUNDARY_SLACK_MS = 1_000

/** The next moment the window changes state (closing starts, or it closes), or null when nothing is left. */
export function nextWindowBoundary(window: Pick<ReplyWindow, 'closesAt'>, nowMs: number): number | null {
  if (!window.closesAt) return null
  const closesAt = Date.parse(window.closesAt)
  const closing = closesAt - CLOSING_THRESHOLD_MINUTES * 60_000
  if (nowMs < closing) return closing
  return nowMs < closesAt ? closesAt : null
}

/** Runs `refetch` once just after the window's next boundary; returns the cancel function. */
export function scheduleWindowRefetch(window: Pick<ReplyWindow, 'closesAt'>, refetch: () => void, nowMs = Date.now()): () => void {
  const at = nextWindowBoundary(window, nowMs)
  if (at === null) return () => undefined
  const timer = setTimeout(refetch, at - nowMs + WINDOW_BOUNDARY_SLACK_MS)
  return () => clearTimeout(timer)
}
