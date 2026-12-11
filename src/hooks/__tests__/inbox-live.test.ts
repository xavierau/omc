// INBOX-002 W2 AC-LIVE (plan D4, spec AC-6..AC-9, threat R6, R8): the live
// rules with a fake channel and fake timers, and the Supabase adapter's
// subscription shape with a recording fake client.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const channelCalls: Array<{ kind: string; args: unknown[] }> = []
const removed: unknown[] = []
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

import { LIVE_COALESCE_MS, LIVE_CONNECT_GRACE_MS, coalesce, pollPaused, signalConversationId, startInboxLive, type LiveHandlers, type LiveState } from '../inbox-live'
import { inboxLiveFilters, isRefusal, subscribeInboxLive } from '@/lib/inbox-live-channel'

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

const A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const OPEN = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

function harness(open: string | null = OPEN) {
  let handlers: LiveHandlers | null = null
  const unsubscribe = vi.fn()
  const calls = { list: 0, thread: 0 }
  const states: LiveState[] = []
  const stop = startInboxLive({
    subscribe: (h) => {
      handlers = h
      return unsubscribe
    },
    refetchList: () => void calls.list++,
    refetchThread: () => void calls.thread++,
    openConversationId: () => open,
    onState: (s) => void states.push(s),
  })
  return { channel: () => handlers!, calls, states, stop, unsubscribe }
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
    expect(onStatus).toHaveBeenCalledTimes(1)
    handler({ extension: 'postgres_changes', status: 'error', message: 'invalid column for filter restaurant_id' })
    expect(onStatus).toHaveBeenLastCalledWith('CHANNEL_ERROR')
    expect(isRefusal({ extension: 'broadcast', status: 'error' })).toBe(false)
    expect(isRefusal(null)).toBe(false)
    // And the controller turns it into the reconnecting state even though SUBSCRIBED came first.
    const h = harness()
    h.channel().onStatus('SUBSCRIBED')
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
    h.channel().onStatus('SUBSCRIBED')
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
    h.channel().onStatus('SUBSCRIBED')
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

  it('back to SUBSCRIBED after a drop → live again with exactly one list and one thread refetch', () => {
    const h = harness()
    h.channel().onStatus('SUBSCRIBED')
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 2)
    h.channel().onStatus('CHANNEL_ERROR')
    vi.advanceTimersByTime(30_000)
    h.calls.list = 0
    h.calls.thread = 0
    h.channel().onStatus('SUBSCRIBED')
    h.channel().onStatus('SUBSCRIBED')
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 5)
    expect(h.states).toEqual(['live', 'reconnecting', 'live'])
    expect(h.calls).toEqual({ list: 1, thread: 1 })
  })

  it('no thread open → the catch-up refetches the list only', () => {
    const h = harness(null)
    h.channel().onStatus('SUBSCRIBED')
    vi.advanceTimersByTime(LIVE_COALESCE_MS * 2)
    expect(h.calls).toEqual({ list: 1, thread: 0 })
  })

  it('stop closes the channel; later statuses, signals and timers do nothing', () => {
    const h = harness()
    h.stop()
    expect(h.unsubscribe).toHaveBeenCalledTimes(1)
    h.channel().onStatus('CLOSED')
    h.channel().onSignal(OPEN)
    vi.advanceTimersByTime(LIVE_CONNECT_GRACE_MS * 2)
    expect(h.states).toEqual([])
    expect(h.calls).toEqual({ list: 0, thread: 0 })
  })
})
