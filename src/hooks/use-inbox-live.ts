'use client'

/**
 * INBOX-002 W2 (plan D4): live updates for the inbox page. Wires the rules in
 * inbox-live.ts to the Supabase channel of the current restaurant. Returns the
 * live state; while it is not 'live' the list and thread keep their 10 s poll.
 * W2 r2 F7: each session starts as 'connecting'. Closing one clears its state,
 * so a tenant switch A → B → A never shows A's old 'live' (and never pauses
 * the poll on it).
 */
import { useEffect, useRef, useState } from 'react'
import { useTenant } from '@/hooks/use-tenant'
import { subscribeInboxLive } from '@/lib/inbox-live-channel'
import { startInboxLive, type LiveState, type LiveSubscribe } from './inbox-live'

export interface InboxLiveOptions {
  openConversationId: string | null
  onList: () => void
  onThread: () => void
  /** Tests and stories pass their own channel; the page uses Supabase Realtime. */
  subscribe?: (restaurantId: string) => LiveSubscribe
}

export type LiveCache = { key: string; state: LiveState } | null

/** The state to show for this restaurant: its session's, or 'connecting' until that session reports one. */
export function shownLiveState(cache: LiveCache, restaurantId: string | null): LiveState {
  return cache && cache.key === restaurantId ? cache.state : 'connecting'
}

/** The tab's visibility, for the catch-up when it comes back (F4). */
const documentVisibility = {
  isVisible: () => document.visibilityState === 'visible',
  watchVisible: (onVisible: () => void) => {
    const run = () => {
      if (document.visibilityState === 'visible') onVisible()
    }
    document.addEventListener('visibilitychange', run)
    return () => document.removeEventListener('visibilitychange', run)
  },
}

interface SessionDeps {
  subscribe: LiveSubscribe
  latest: { current: Pick<InboxLiveOptions, 'openConversationId' | 'onList' | 'onThread'> }
  setLive: (cache: LiveCache) => void
  visibility?: Pick<Parameters<typeof startInboxLive>[0], 'isVisible' | 'watchVisible'>
}

/** One live session for one restaurant; the returned close also clears its state (F7). */
export function openLiveSession(restaurantId: string, deps: SessionDeps): () => void {
  const stop = startInboxLive({
    subscribe: deps.subscribe,
    refetchList: () => deps.latest.current.onList(),
    refetchThread: () => deps.latest.current.onThread(),
    openConversationId: () => deps.latest.current.openConversationId,
    onState: (state) => deps.setLive({ key: restaurantId, state }),
    ...deps.visibility,
  })
  return () => {
    stop()
    deps.setLive(null)
  }
}

export function useInboxLive({ openConversationId, onList, onThread, subscribe = subscribeInboxLive }: InboxLiveOptions): LiveState {
  const { restaurantId } = useTenant()
  const [live, setLive] = useState<LiveCache>(null)
  const latest = useRef({ openConversationId, onList, onThread })
  useEffect(() => {
    latest.current = { openConversationId, onList, onThread }
  }, [openConversationId, onList, onThread])

  useEffect(() => {
    if (!restaurantId) return
    return openLiveSession(restaurantId, { subscribe: subscribe(restaurantId), latest, setLive, visibility: documentVisibility })
  }, [restaurantId, subscribe])

  return shownLiveState(live, restaurantId)
}
