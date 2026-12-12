/**
 * INBOX-002 W2 (plan D3/D4, threat R6, R7): the Supabase Realtime side of the
 * inbox live updates. One channel on public.inbox_live_signals, INSERT and
 * UPDATE only (a DELETE is retention and is not RLS-filtered), filtered to the
 * current restaurant; RLS on the table is the real boundary (R7). The row is
 * passed on as a conversation id only (R6). Same browser client as
 * supabase-broadcast.ts.
 *
 * Two things found on the local Realtime walk:
 *   - The socket must carry the user's session token BEFORE the join. Joined
 *     as anon, Realtime refuses the filter (`has_column_privilege(anon, …)`:
 *     "invalid column for filter restaurant_id"), so setAuth() runs first.
 *   - Realtime reports such a refusal as a `system` message after the join
 *     already answered ok (SUBSCRIBED). That message counts as not subscribed,
 *     so the page keeps its 10 s poll instead of going silent.
 *   - W2 r2 F3: so SUBSCRIBED alone is not live. The `system` ok for
 *     postgres_changes is forwarded as LIVE_READY, and only that goes live.
 */
import type { RealtimeChannel } from '@supabase/supabase-js'
import { createBrowserSupabaseClient } from '@/infrastructure/supabase/client'
import { LIVE_READY, signalConversationId, type LiveHandlers, type LiveSubscribe } from '@/hooks/inbox-live'

export const INBOX_LIVE_TABLE = 'inbox_live_signals'
export const INBOX_LIVE_EVENTS = ['INSERT', 'UPDATE'] as const
/** The status the page sees when Realtime refuses the postgres_changes subscription. */
export const LIVE_REFUSED = 'CHANNEL_ERROR'

/** The postgres_changes filters, one per event (never '*'). */
export function inboxLiveFilters(restaurantId: string) {
  return INBOX_LIVE_EVENTS.map((event) => ({ event, schema: 'public', table: INBOX_LIVE_TABLE, filter: `restaurant_id=eq.${restaurantId}` }))
}

/** A Realtime `system` message that refuses the postgres_changes subscription. */
export function isRefusal(payload: unknown): boolean {
  const p = payload as { extension?: unknown; status?: unknown } | null
  return p?.extension === 'postgres_changes' && p.status === 'error'
}

/** The status a postgres_changes `system` message stands for: live, refused, or nothing (other extensions). */
export function systemStatus(payload: unknown): string | null {
  const p = payload as { extension?: unknown; status?: unknown } | null
  if (p?.extension !== 'postgres_changes') return null
  if (p.status === 'ok') return LIVE_READY
  return isRefusal(p) ? LIVE_REFUSED : null
}

export function subscribeInboxLive(restaurantId: string): LiveSubscribe {
  return ({ onSignal, onStatus }: LiveHandlers) => {
    const supabase = createBrowserSupabaseClient()
    let channel: RealtimeChannel | null = null
    let closed = false
    const open = () => {
      if (closed) return
      const name = `inbox-live:${restaurantId}:${Math.random().toString(36).slice(2, 10)}`
      let next = supabase.channel(name)
      for (const filter of inboxLiveFilters(restaurantId)) {
        next = next.on('postgres_changes', filter, (payload) => onSignal(signalConversationId(payload.new)))
      }
      next = next.on('system', {}, (payload) => {
        const status = systemStatus(payload)
        if (status) onStatus(status)
      })
      channel = next.subscribe((status) => onStatus(status))
    }
    // The session token first (see above); a failure still opens the channel, and Realtime's refusal then shows.
    supabase.realtime.setAuth().then(open, open)
    return () => {
      closed = true
      if (channel) void supabase.removeChannel(channel)
    }
  }
}
