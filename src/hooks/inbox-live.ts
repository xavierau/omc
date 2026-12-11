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
 *   - While the channel is not SUBSCRIBED the page keeps the slice-1 poll and,
 *     after a short grace on first connect (or at once after a drop), shows
 *     the reconnecting state (AC-9). Each time it becomes SUBSCRIBED it
 *     catches up with one list and one thread refetch.
 */

export const LIVE_COALESCE_MS = 1_000
/** First connect: no banner for this long, so a normal page load never flashes it. */
export const LIVE_CONNECT_GRACE_MS = 2_000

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
  let grace: ReturnType<typeof setTimeout> | null = setTimeout(() => setState('reconnecting'), LIVE_CONNECT_GRACE_MS)

  function setState(next: LiveState) {
    if (grace) clearTimeout(grace)
    grace = null
    if (stopped || next === state) return
    state = next
    options.onState(next)
  }

  function catchUp() {
    list.fire()
    if (options.openConversationId()) thread.fire()
  }

  const unsubscribe = options.subscribe({
    onSignal(conversationId) {
      if (stopped) return
      list.fire()
      const open = options.openConversationId()
      if (open && conversationId === open) thread.fire()
    },
    onStatus(status) {
      if (status !== 'SUBSCRIBED') return setState('reconnecting')
      if (state === 'live' || stopped) return
      setState('live')
      catchUp()
    },
  })

  return () => {
    stopped = true
    if (grace) clearTimeout(grace)
    list.cancel()
    thread.cancel()
    unsubscribe()
  }
}

/** AC-9: the 10 s poll pauses only while the channel is SUBSCRIBED. */
export function pollPaused(state: LiveState): boolean {
  return state === 'live'
}

/** The conversation id of a signal row, or null; nothing else in the row is read (R6). */
export function signalConversationId(row: unknown): string | null {
  const id = (row as { conversation_id?: unknown } | null)?.conversation_id
  return typeof id === 'string' ? id : null
}
