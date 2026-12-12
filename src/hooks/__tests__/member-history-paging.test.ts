import { describe, it, expect } from 'vitest'
import { canLoadMore, receivePage, startHistory, startMore } from '@/hooks/member-history-paging'
import type { HistoryItem } from '@/domain/entities/member-history'

const ev = (n: number): HistoryItem => ({ kind: 'event', id: `id-${n}`, at: `2026-12-12T03:04:0${n}.000000Z`, eventType: 'join', detail: {} })

describe('member history paging', () => {
  it('shows the first page, then appends the next one once', () => {
    let s = receivePage(startHistory('m1', 1), 'm1', 1, { items: [ev(3), ev(2)], nextCursor: 'c1' })
    expect(canLoadMore(s)).toBe(true)
    s = startMore(s, 2)
    expect(canLoadMore(s)).toBe(false)
    expect(startMore(s, 3)).toBe(s)
    s = receivePage(s, 'm1', 2, { items: [ev(2), ev(1)], nextCursor: null })
    expect(s.items.map((i) => i.id)).toEqual(['id-3', 'id-2', 'id-1'])
    expect(s.status).toBe('ready')
    expect(canLoadMore(s)).toBe(false)
  })

  it('drops a reply for another member or an older request', () => {
    const s = startHistory('m2', 5)
    expect(receivePage(s, 'm1', 5, { items: [ev(1)], nextCursor: null })).toBe(s)
    expect(receivePage(s, 'm2', 4, { items: [ev(1)], nextCursor: null })).toBe(s)
  })

  it('keeps loaded items when Load more fails, and allows a retry', () => {
    let s = receivePage(startHistory('m1', 1), 'm1', 1, { items: [ev(2)], nextCursor: 'c1' })
    s = receivePage(startMore(s, 2), 'm1', 2, null)
    expect(s.status).toBe('moreError')
    expect(s.items).toHaveLength(1)
    expect(canLoadMore(s)).toBe(true)
  })

  it('distinguishes an empty history from a failed first load', () => {
    expect(receivePage(startHistory('m1', 1), 'm1', 1, { items: [], nextCursor: null }).status).toBe('ready')
    expect(receivePage(startHistory('m1', 1), 'm1', 1, null).status).toBe('error')
  })
})
