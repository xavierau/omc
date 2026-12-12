/**
 * INBOX-002 W2 (plan D4, spec AC-6..AC-9, threat R6, R8): the live-update
 * rules, pure so the hook stays thin and the rules are tested with a fake
 * channel and fake timers.
 *
 *   - A signal is only a cue: it names a conversation id and nothing else is
 *     read from it (R6). The list and the open thread refetch through the
 *     tenant-checked API.
 *   - Refetches are coalesced per target: the first cue runs at once, further
 *     cues inside the window run once when it ends (R8: 100 cues in 1 s → ≤2).
 *   - The join ack (SUBSCRIBED) is not live yet: postgres_changes is active
 *     only once Realtime sends its `system` ok (W2 r2 F3, forwarded as
 *     LIVE_READY). Until then the page keeps the slice-1 poll and, after a
 *     short grace on first connect (or at once after a drop), shows the
 *     reconnecting state (AC-9). Each time it becomes live it catches up
 *     with one list and one thread refetch.
 *   - W2 r3 N5: on first connect the join ack restarts the grace with
 *     LIVE_JOINED_GRACE_MS (without going live), so a slow hosted
 *     postgres_changes ok does not flash the banner.
 *   - While live, a slow safety refetch (LIVE_SAFETY_MS) catches what no
 *     signal reports (W2 r2 F1), and a tab coming back to visible catches up
 *     in every state (F4).
 */

export const LIVE_COALESCE_MS = 1_000
/** First connect: no banner for this long, so a normal page load never flashes it. */
export const LIVE_CONNECT_GRACE_MS = 2_000
/** First connect, once joined: this long for the postgres_changes ok before the banner shows (N5). */
export const LIVE_JOINED_GRACE_MS = 5_000
/** While live: one list and one thread refetch at least this often, signals or not (W2 r2 F1). */
export const LIVE_SAFETY_MS = 60_000
/** The status the channel forwards once postgres_changes is active (Realtime's `system` ok). */
export const LIVE_READY = 'POSTGRES_CHANGES_OK'
/** The join ack: the channel is joined, but postgres_changes is not active yet. */
const JOINED = 'SUBSCRIBED'

export type LiveState = 'connecting' | 'live' | 'reconnecting'

export interface LiveHandlers {
  onSignal: (conversationId: string | null) => void
  onStatus: (status: string) => void
}

/** Opens the channel and returns the function that closes it. */
export type LiveSubscribe = (handlers: LiveHandlers) => () => void

export interface LiveOptions {
  subscribe: LiveSubscribe
  refetchList: () => void
  refetchThread: () => void
  openConversationId: () => string | null
  onState: (state: LiveState) => void
  /** Calls back each time the tab becomes visible; returns the unwatch function. */
  watchVisible?: (onVisible: () => void) => () => void
  isVisible?: () => boolean
}

export interface Coalescer {
  fire: () => void
  cancel: () => void
}

/** Leading + trailing: at most one run per window, and a cue inside the window is never lost. */
export function coalesce(run: () => void, ms: number): Coalescer {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending = false
  const close = () => {
    timer = null
    if (!pending) return
    pending = false
    run()
    timer = setTimeout(close, ms)
  }
  return {
    fire() {
      if (timer) {
        pending = true
        return
      }
      run()
      timer = setTimeout(close, ms)
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
      pending = false
    },
  }
}

/** Starts the subscription; returns stop(). */
export function startInboxLive(options: LiveOptions): () => void {
  const list = coalesce(options.refetchList, LIVE_COALESCE_MS)
  const thread = coalesce(options.refetchThread, LIVE_COALESCE_MS)
  let state: LiveState = 'connecting'
  let stopped = false
  const startGrace = (ms: number) => setTimeout(() => setState('reconnecting'), ms)
  let grace: ReturnType<typeof setTimeout> | null = startGrace(LIVE_CONNECT_GRACE_MS)
  let safety: ReturnType<typeof setInterval> | null = null
  const isVisible = options.isVisible ?? (() => true)

  function setState(next: LiveState) {
    if (grace) clearTimeout(grace)
    grace = null
    if (stopped || next === state) return
    state = next
    if (safety) clearInterval(safety)
    safety = next === 'live' ? setInterval(() => isVisible() && catchUp(), LIVE_SAFETY_MS) : null
    options.onState(next)
  }

  /** N5: the join ack on first connect (grace still pending) gives the ok more time; after a drop it changes nothing. */
  function joined() {
    if (!grace || stopped) return
    clearTimeout(grace)
    grace = startGrace(LIVE_JOINED_GRACE_MS)
  }

  function catchUp() {
    if (stopped) return
    list.fire()
    if (options.openConversationId()) thread.fire()
  }

  const unwatch = options.watchVisible?.(catchUp)

  const unsubscribe = options.subscribe({
    onSignal(conversationId) {
      if (stopped) return
      list.fire()
      const open = options.openConversationId()
      if (open && conversationId === open) thread.fire()
    },
    onStatus(status) {
      if (status === JOINED) return joined()
      if (status !== LIVE_READY) return setState('reconnecting')
      if (state === 'live' || stopped) return
      setState('live')
      catchUp()
    },
  })

  return () => {
    stopped = true
    if (grace) clearTimeout(grace)
    if (safety) clearInterval(safety)
    unwatch?.()
    list.cancel()
    thread.cancel()
    unsubscribe()
  }
}

/** AC-9: the 10 s poll pauses only while live (postgres_changes active, not just joined). */
export function pollPaused(state: LiveState): boolean {
  return state === 'live'
}

/** The conversation id of a signal row, or null; nothing else in the row is read (R6). */
export function signalConversationId(row: unknown): string | null {
  const id = (row as { conversation_id?: unknown } | null)?.conversation_id
  return typeof id === 'string' ? id : null
}
