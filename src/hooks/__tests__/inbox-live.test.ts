// INBOX-002 W2 AC-LIVE (plan D4, spec AC-6..AC-9, threat R6, R8): the live
// rules with a fake channel and fake timers, and the Supabase adapter's
// subscription shape with a recording fake client.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const channelCalls: Array<{ kind: string; args: unknown[] }> = []
const removed: unknown[] = []
vi.mock('@/hooks/use-tenant', () => ({ useTenant: () => ({ restaurantId: null }) }))
vi.mock('@/infrastructure/supabase/client', () => ({
  createBrowserSupabaseClient: () => {
    const channel = {
      on: (...args: unknown[]) => {
        channelCalls.push({ kind: 'on', args })
        return channel
      },
      subscribe: (cb: (s: string) => void) => {
        channelCalls.push({ kind: 'subscribe', args: [] })
        cb('SUBSCRIBED')
        return channel
      },
    }
    return {
      realtime: {
        setAuth: async () => {
          channelCalls.push({ kind: 'setAuth', args: [] })
        },
      },
      channel: (name: string) => {
        channelCalls.push({ kind: 'channel', args: [name] })
        return channel
      },
      removeChannel: async (c: unknown) => {
        removed.push(c)
        return 'ok'
      },
    }
  },
}))

import { LIVE_COALESCE_MS, LIVE_CONNECT_GRACE_MS, LIVE_JOINED_GRACE_MS, LIVE_READY, LIVE_SAFETY_MS, coalesce, pollPaused, signalConversationId, startInboxLive, type LiveHandlers, type LiveState } from '../inbox-live'
import { inboxLiveFilters, isRefusal, subscribeInboxLive, systemStatus } from '@/lib/inbox-live-channel'
import { openLiveSession, shownLiveState, type LiveCache } from '../use-inbox-live'

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

const A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const OPEN = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

/** A fake tab: `show()` fires visibilitychange to visible; `hide()` makes the tab hidden. */
function fakeTab() {
  let visible = true
  const listeners = new Set<() => void>()
  return {
    isVisible: () => visible,
    watchVisible: (cb: () => void) => {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
    hide: () => void (visible = false),
    show: () => {
      visible = true
      for (const cb of listeners) cb()
    },
    listeners,
  }
}

function harness(open: string | null = OPEN) {
  let handlers: LiveHandlers | null = null
  const unsubscribe = vi.fn()
  const calls = { list: 0, thread: 0 }
  const states: LiveState[] = []
  const tab = fakeTab()
  const stop = startInboxLive({
    subscribe: (h) => {
      handlers = h
      return unsubscribe
    },
    refetchList: () => void calls.list++,
    refetchThread: () => void calls.thread++,
    openConversationId: () => open,
    onState: (s) => void states.push(s),
    isVisible: tab.isVisible,
    watchVisible: tab.watchVisible,
  })
  return { channel: () => handlers!, calls, states, stop, unsubscribe, tab }
}

/** Joined and postgres_changes active: the controller is live, its catch-up settled, counters zeroed. */
function liveHarness(open: string | null = OPEN) {
  const h = harness(open)
  h.channel().onStatus('SUBSCRIBED')
  h.channel().onStatus(LIVE_READY)
  vi.advanceTimersByTime(LIVE_COALESCE_MS * 2)
  h.calls.list = 0
  h.calls.thread = 0
  return h
}

beforeEach(() => {
  vi.useFakeTimers()
  channelCalls.length = 0
  removed.length = 0
})
afterEach(() => {
  vi.useRealTimers()
})

describe('AC-LIVE the subscription: INSERT and UPDATE on inbox_live_signals, filtered to the tenant, never "*"', () => {
  it('the filters name the table, the two events and restaurant_id=eq.<tenant>', () => {
    expect(inboxLiveFilters(A)).toEqual([
      { event: 'INSERT', schema: 'public', table: 'inbox_live_signals', filter: `restaurant_id=eq.${A}` },
      { event: 'UPDATE', schema: 'public', table: 'inbox_live_signals', filter: `restaurant_id=eq.${A}` },
    ])
  })

  it('the Supabase adapter sets the session token before the join, registers exactly those two postgres_changes listeners, passes the status on, and removes the channel on stop', async () => {
    const onSignal = vi.fn()
    const onStatus = vi.fn()
    const close = subscribeInboxLive(A)({ onSignal, onStatus })
    await flush()
    expect(channelCalls.map((c) => c.kind).slice(0, 2)).toEqual(['setAuth', 'channel'])
    const ons = channelCalls.filter((c) => c.kind === 'on' && c.args[0] === 'postgres_changes')
    expect(ons.map((c) => c.args[0])).toEqual(['postgres_changes', 'postgres_changes'])
    expect(ons.map((c) => (c.args[1] as { event: string }).event)).toEqual(['INSERT', 'UPDATE'])
    for (const c of ons) expect(c.args[1]).toMatchObject({ schema: 'public', table: 'inbox_live_signals', filter: `restaurant_id=eq.${A}` })
    expect(JSON.stringify(ons.map((c) => c.args[1]))).not.toContain('"*"')
    expect(onStatus).toHaveBeenCalledWith('SUBSCRIBED')
    // A change hands on only the conversation id (R6).
    const handler = ons[0].args[2] as (p: { new: unknown }) => void
    handler({ new: { id: 'sig', conversation_id: OPEN, restaurant_id: A, kind: 'message', changed_at: 'now', text: 'SENTINEL-BODY', phone: '+85291234567' } })
    expect(onSignal).toHaveBeenCalledWith(OPEN)
    close()
    expect(removed).toHaveLength(1)
  })

  it('Realtime refusing the subscription after the join (system error) counts as not subscribed, so the poll keeps going', async () => {
    const onStatus = vi.fn()
    subscribeInboxLive(A)({ onSignal: vi.fn(), onStatus })
    await flush()
    const system = channelCalls.find((c) => c.kind === 'on' && c.args[0] === 'system')!
    const handler = system.args[2] as (p: unknown) => void
    handler({ extension: 'postgres_changes', status: 'ok', message: 'Subscribed to PostgreSQL' })
    expect(onStatus).toHaveBeenLastCalledWith(LIVE_READY)
    handler({ extension: 'postgres_changes', status: 'error', message: 'invalid column for filter restaurant_id' })
    expect(onStatus).toHaveBeenLastCalledWith('CHANNEL_ERROR')
    handler({ extension: 'broadcast', status: 'ok' })
    expect(onStatus).toHaveBeenCalledTimes(3)
    expect(systemStatus({ extension: 'presence', status: 'ok' })).toBeNull()
    expect(isRefusal({ extension: 'broadcast', status: 'error' })).toBe(false)
    expect(isRefusal(null)).toBe(false)
    // And the controller turns it into the reconnecting state even though SUBSCRIBED came first.
    const h = harness()
    h.channel().onStatus('SUBSCRIBED')
    h.channel().onStatus(LIVE_READY)
    h.channel().onStatus('CHANNEL_ERROR')
    expect(h.states).toEqual(['live', 'reconnecting'])
  })

  it('closed before the token step finishes → no channel is ever opened', async () => {
    const close = subscribeInboxLive(A)({ onSignal: vi.fn(), onStatus: vi.fn() })
    close()
    await flush()
    expect(channelCalls.filter((c) => c.kind === 'channel')).toHaveLength(0)
  })

  it('R6 a signal row yields its conversation id and nothing else; a malformed row yields null', () => {
    expect(signalConversationId({ conversation_id: OPEN, text: 'SENTINEL', phone: '+852', name: 'Ann' })).toBe(OPEN)
    expect(signalConversationId({ id: 'x' })).toBeNull()
    expect(signalConversationId(null)).toBeNull()
  })
})

describe('AC-LIVE R8 refetches are coalesced: at most one list and one thread refetch per second', () => {
  it('100 events in 1 s → 2 list refetches (the first at once, one trailing) and 2 thread refetches', () => {
    const h = harness()
    h.channel().onStatus(LIVE_READY)
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 3)
    h.calls.list = 0
    h.calls.thread = 0
    for (let i = 0; i < 100; i++) {
      h.channel().onSignal(OPEN)
      vi.advanceTimersByTime(9)
    }
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 3)
    expect(h.calls.list).toBeLessThanOrEqual(2)
    expect(h.calls.list).toBe(2)
    expect(h.calls.thread).toBe(2)
  })

  it('an event for another conversation refetches the list only, never the open thread', () => {
    const h = harness()
    h.channel().onStatus(LIVE_READY)
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 2)
    h.calls.list = 0
    h.calls.thread = 0
    h.channel().onSignal(OTHER)
    h.channel().onSignal(null)
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 2)
    expect(h.calls).toEqual({ list: 2, thread: 0 })
  })

  it('coalesce: a cue inside the window is never lost, and no run happens without a cue', () => {
    const run = vi.fn()
    const c = coalesce(run, 1000)
    c.fire()
    expect(run).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5000)
    expect(run).toHaveBeenCalledTimes(1)
    c.fire()
    vi.advanceTimersByTime(500)
    c.fire()
    expect(run).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(500)
    expect(run).toHaveBeenCalledTimes(3)
  })
})

describe('AC-LIVE AC-9 reconnecting state, the poll fallback and the catch-up on reconnect', () => {
  it('not SUBSCRIBED (error, timeout, closed) → reconnecting at once, and the poll is not paused', () => {
    for (const status of ['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED']) {
      const h = harness()
      h.channel().onStatus(status)
      expect(h.states).toEqual(['reconnecting'])
      expect(pollPaused('reconnecting')).toBe(false)
      h.stop()
    }
    expect(pollPaused('connecting')).toBe(false)
    expect(pollPaused('live')).toBe(true)
  })

  it('no answer from the channel (local Supabase has no Realtime) → reconnecting after the grace period, never before', () => {
    const h = harness()
    vi.advanceTimersByTime(LIVE_CONNECT_GRACE_MS - 1)
    expect(h.states).toEqual([])
    vi.advanceTimersByTime(1)
    expect(h.states).toEqual(['reconnecting'])
  })

  it('back to live after a drop → live again with exactly one list and one thread refetch', () => {
    const h = harness()
    h.channel().onStatus(LIVE_READY)
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 2)
    h.channel().onStatus('CHANNEL_ERROR')
    vi.advanceTimersByTime(30_000)
    h.calls.list = 0
    h.calls.thread = 0
    h.channel().onStatus('SUBSCRIBED')
    h.channel().onStatus(LIVE_READY)
    h.channel().onStatus(LIVE_READY)
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 5)
    expect(h.states).toEqual(['live', 'reconnecting', 'live'])
    expect(h.calls).toEqual({ list: 1, thread: 1 })
  })

  it('no thread open → the catch-up refetches the list only', () => {
    const h = harness(null)
    h.channel().onStatus(LIVE_READY)
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 2)
    expect(h.calls).toEqual({ list: 1, thread: 0 })
  })

  it('stop closes the channel; later statuses, signals, timers and tab changes do nothing', () => {
    const h = liveHarness()
    h.stop()
    expect(h.unsubscribe).toHaveBeenCalledTimes(1)
    expect(h.tab.listeners.size).toBe(0)
    h.channel().onStatus('CLOSED')
    h.channel().onSignal(OPEN)
    vi.advanceTimersByTime(LIVE_SAFETY_MS * 3)
    expect(h.states).toEqual(['live'])
    expect(h.calls).toEqual({ list: 0, thread: 0 })
  })
})

describe('AC-F3 the join ack is not live: only the postgres_changes ok goes live (W2 r2 F3)', () => {
  it('SUBSCRIBED alone keeps connecting: no state change, poll on, no catch-up; the grace still ends in reconnecting', () => {
    const h = harness()
    h.channel().onStatus('SUBSCRIBED')
    vi.advanceTimersByTime(LIVE_JOINED_GRACE_MS - 1) // W2 r3 N5: the ack restarts the grace with the joined grace
    expect(h.states).toEqual([])
    expect(pollPaused(shownLiveState(null, A))).toBe(false)
    expect(h.calls).toEqual({ list: 0, thread: 0 })
    vi.advanceTimersByTime(1)
    expect(h.states).toEqual(['reconnecting'])
  })

  it('the ok system message → live with exactly one list and one thread catch-up', () => {
    const h = harness()
    h.channel().onStatus('SUBSCRIBED')
    h.channel().onStatus(LIVE_READY)
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 5)
    expect(h.states).toEqual(['live'])
    expect(pollPaused('live')).toBe(true)
    expect(h.calls).toEqual({ list: 1, thread: 1 })
  })

  it('the error system message → reconnecting (poll on), through the adapter mapping', () => {
    const h = harness()
    h.channel().onStatus('SUBSCRIBED')
    h.channel().onStatus(systemStatus({ extension: 'postgres_changes', status: 'error', message: 'invalid column for filter restaurant_id' })!)
    expect(h.states).toEqual(['reconnecting'])
    expect(h.calls).toEqual({ list: 0, thread: 0 })
  })

  it('after a drop, the re-join ack alone stays reconnecting until the ok arrives', () => {
    const h = liveHarness()
    h.channel().onStatus('CLOSED')
    h.channel().onStatus('SUBSCRIBED')
    expect(h.states).toEqual(['live', 'reconnecting'])
    h.channel().onStatus(LIVE_READY)
    expect(h.states).toEqual(['live', 'reconnecting', 'live'])
  })
})

describe('AC-F1 while live with no signals, a safety refetch every 60 s (W2 r2 F1)', () => {
  it('no signals for 60 s → the list and the open thread refetch once; again 60 s later', () => {
    const h = liveHarness() // went live 2 s ago (its catch-up settled)
    vi.advanceTimersByTime(LIVE_SAFETY_MS - LIVE_COALESCE_MS * 2 - 1)
    expect(h.calls).toEqual({ list: 0, thread: 0 })
    vi.advanceTimersByTime(1)
    expect(h.calls).toEqual({ list: 1, thread: 1 })
    vi.advanceTimersByTime(LIVE_SAFETY_MS)
    expect(h.calls).toEqual({ list: 2, thread: 2 })
    expect(LIVE_SAFETY_MS).toBeLessThanOrEqual(60_000)
  })

  it('a hidden tab skips the safety refetch (the visible catch-up covers it); not live → no safety refetch (the 10 s poll runs)', () => {
    const h = liveHarness()
    h.tab.hide()
    vi.advanceTimersByTime(LIVE_SAFETY_MS * 2)
    expect(h.calls).toEqual({ list: 0, thread: 0 })
    const r = harness()
    r.channel().onStatus('CHANNEL_ERROR')
    vi.advanceTimersByTime(LIVE_SAFETY_MS * 2)
    expect(r.calls).toEqual({ list: 0, thread: 0 })
  })
})

describe('AC-F4 a tab coming back to visible catches up in every state (W2 r2 F4)', () => {
  it('while live: one list and one thread refetch', () => {
    const h = liveHarness()
    h.tab.hide()
    h.tab.show()
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 3)
    expect(h.calls).toEqual({ list: 1, thread: 1 })
  })

  it('while connecting and while reconnecting: one list and one thread refetch each time', () => {
    const h = harness()
    h.tab.show()
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 3)
    expect(h.calls).toEqual({ list: 1, thread: 1 })
    h.channel().onStatus('CHANNEL_ERROR')
    h.tab.show()
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 3)
    expect(h.calls).toEqual({ list: 2, thread: 2 })
  })
})

describe('AC-NITS F7 a new live session always starts as connecting (W2 r2 F7)', () => {
  it('tenant A live → B → back to A: A shows connecting until its new session reports', () => {
    let cache: LiveCache = null
    const setLive = (c: LiveCache) => void (cache = c)
    const channels: LiveHandlers[] = []
    const subscribe = () => (h: LiveHandlers) => {
      channels.push(h)
      return () => undefined
    }
    const latest = { current: { openConversationId: null, onList: () => undefined, onThread: () => undefined } }
    const B = 'bbbbbbbb-0000-4000-8000-00000000000b'
    const closeA = openLiveSession(A, { subscribe: subscribe(), latest, setLive })
    channels[0].onStatus(LIVE_READY)
    expect(shownLiveState(cache, A)).toBe('live')
    closeA()
    const closeB = openLiveSession(B, { subscribe: subscribe(), latest, setLive })
    expect(shownLiveState(cache, B)).toBe('connecting')
    closeB()
    openLiveSession(A, { subscribe: subscribe(), latest, setLive })
    expect(shownLiveState(cache, A)).toBe('connecting')
    expect(pollPaused(shownLiveState(cache, A))).toBe(false)
  })
})

describe('AC-NITS N5 the join ack restarts the first-connect grace, so a slow postgres_changes ok does not flash the banner (W2 r3 N5)', () => {
  it('join ack at 300 ms, ok at 2.4 s → never reconnecting, straight to live', () => {
    const h = harness()
    vi.advanceTimersByTime(300)
    h.channel().onStatus('SUBSCRIBED')
    expect(h.states).toEqual([])
    vi.advanceTimersByTime(2_100)
    expect(h.states).toEqual([])
    h.channel().onStatus(LIVE_READY)
    expect(h.states).toEqual(['live'])
  })

  it('the ack alone never goes live; with no ok the banner still comes, LIVE_JOINED_GRACE_MS after the ack', () => {
    const h = harness()
    vi.advanceTimersByTime(300)
    h.channel().onStatus('SUBSCRIBED')
    vi.advanceTimersByTime(LIVE_JOINED_GRACE_MS - 1)
    expect(h.states).toEqual([])
    vi.advanceTimersByTime(1)
    expect(h.states).toEqual(['reconnecting'])
    vi.advanceTimersByTime(60_000)
    expect(h.states).toEqual(['reconnecting'])
    expect(h.calls).toEqual({ list: 0, thread: 0 })
  })

  it('no ack at all → reconnecting after the first-connect grace, as before', () => {
    const h = harness()
    vi.advanceTimersByTime(LIVE_CONNECT_GRACE_MS)
    expect(h.states).toEqual(['reconnecting'])
  })

  it('after a drop the re-join ack does not hide the banner or restart anything', () => {
    const h = liveHarness()
    h.channel().onStatus('CLOSED')
    h.channel().onStatus('SUBSCRIBED')
    vi.advanceTimersByTime(60_000)
    expect(h.states).toEqual(['live', 'reconnecting'])
  })
})
