/**
 * MEM-005: the History section's paging state. Pure, so the rules (a page is
 * appended once, a reply for another member or an older request is dropped)
 * are tested without React; use-member-history.ts only wires it to fetches.
 */
import type { HistoryItem, MemberHistoryPage } from '@/domain/entities/member-history'

export type HistoryStatus = 'loading' | 'ready' | 'error' | 'loadingMore' | 'moreError'

export interface HistoryState {
  memberId: string
  /** Bumped by every request; a reply carrying another number is stale. */
  request: number
  status: HistoryStatus
  items: HistoryItem[]
  nextCursor: string | null
}

export const historyItemKey = (i: Pick<HistoryItem, 'kind' | 'id'>) => `${i.kind}-${i.id}`

export function startHistory(memberId: string, request: number): HistoryState {
  return { memberId, request, status: 'loading', items: [], nextCursor: null }
}

/** Load more is allowed only from a settled page that has a next one. */
export function canLoadMore(s: HistoryState): boolean {
  return (s.status === 'ready' || s.status === 'moreError') && s.nextCursor !== null
}

export function startMore(s: HistoryState, request: number): HistoryState {
  return canLoadMore(s) ? { ...s, request, status: 'loadingMore' } : s
}

/** Applies a reply to request `request` for `memberId`; null = the request failed. */
export function receivePage(s: HistoryState, memberId: string, request: number, page: MemberHistoryPage | null): HistoryState {
  if (memberId !== s.memberId || request !== s.request) return s
  const more = s.status === 'loadingMore'
  if (!page) return { ...s, status: more ? 'moreError' : 'error' }
  const seen = new Set(s.items.map(historyItemKey))
  const fresh = page.items.filter((i) => !seen.has(historyItemKey(i)))
  return { ...s, status: 'ready', items: more ? [...s.items, ...fresh] : page.items, nextCursor: page.nextCursor }
}
