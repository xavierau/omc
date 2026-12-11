'use client'

/**
 * INBOX-002 W2 (plan D4): live updates for the inbox page. Wires the rules in
 * inbox-live.ts to the Supabase channel of the current restaurant. Returns the
 * live state; while it is not 'live' the list and thread keep their 10 s poll.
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

export function useInboxLive({ openConversationId, onList, onThread, subscribe = subscribeInboxLive }: InboxLiveOptions): LiveState {
  const { restaurantId } = useTenant()
  const [live, setLive] = useState<{ key: string; state: LiveState } | null>(null)
  const latest = useRef({ openConversationId, onList, onThread })
  useEffect(() => {
    latest.current = { openConversationId, onList, onThread }
  }, [openConversationId, onList, onThread])

  useEffect(() => {
    if (!restaurantId) return
    return startInboxLive({
      subscribe: subscribe(restaurantId),
      refetchList: () => latest.current.onList(),
      refetchThread: () => latest.current.onThread(),
      openConversationId: () => latest.current.openConversationId,
      onState: (state) => setLive({ key: restaurantId, state }),
    })
  }, [restaurantId, subscribe])

  return live && live.key === restaurantId ? live.state : 'connecting'
}
