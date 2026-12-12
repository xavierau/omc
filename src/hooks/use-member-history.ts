'use client'

/**
 * MEM-005: loads a member's history page by page for the member panel. The
 * request counter lives in a ref so a second "Load more" click while one is
 * in flight is ignored (the state check alone would see a stale render), and
 * a reply for an earlier member or request is dropped by receivePage.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchMemberHistory } from './member-history-client'
import { canLoadMore, receivePage, startHistory, startMore, type HistoryState } from './member-history-paging'

export function useMemberHistory(memberId: string) {
  const request = useRef(0)
  const current = useRef<HistoryState>(startHistory(memberId, 0))
  const [state, setState] = useState<HistoryState>(() => startHistory(memberId, 0))

  const commit = useCallback((next: HistoryState) => {
    current.current = next
    setState(next)
  }, [])

  const load = useCallback(
    async (more: boolean) => {
      const base = current.current
      if (more && !canLoadMore(base)) return
      const n = ++request.current
      const started = more ? startMore(base, n) : startHistory(memberId, n)
      commit(started)
      const page = await fetchMemberHistory(memberId, more ? base.nextCursor : null)
      commit(receivePage(current.current, memberId, n, page))
    },
    [memberId, commit]
  )

  useEffect(() => {
    void load(false)
  }, [load])

  return {
    state,
    loadMore: () => void load(true),
    retry: () => void load(current.current.status === 'moreError'),
  }
}
