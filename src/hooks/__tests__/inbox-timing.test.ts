// INBOX-001 W2c F8 / F9 (review nits 8, 9) with a fake clock: the list's "now" moves past midnight,
// and a failed mark-read is sent again on the next poll until it lands (then the badge clears).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createReadTracker, startInboxClock } from '../inbox-timing'
import { formatListTime } from '@/components/dashboard/inbox/inbox-format'

afterEach(() => vi.useRealTimers())

describe('F8 list times refresh after the day changes', () => {
  it('a page opened at 23:59 HKT shows a 23:00 message as a time, and as a date after midnight', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T15:59:00Z')) // 23:59 in Hong Kong
    const message = '2026-12-10T15:00:00Z' // 23:00 in Hong Kong
    let now = new Date()
    const stop = startInboxClock((t) => (now = t))
    expect(formatListTime(message, 'en', now)).toBe('23:00')
    vi.advanceTimersByTime(2 * 60_000) // 00:01 on 11 Dec
    expect(formatListTime(message, 'en', now)).not.toBe('23:00')
    expect(formatListTime(message, 'en', now)).toMatch(/10/)
    stop()
    const frozen = now
    vi.advanceTimersByTime(5 * 60_000)
    expect(now).toBe(frozen)
  })
})

describe('F9 a failed mark-read is retried on the next poll', () => {
  it('fails once, is sent again on the next poll, then stops once it succeeded and unread is 0', async () => {
    const tracker = createReadTracker()
    const server = { unread: 2, failNext: true, posts: 0 }
    const post = async () => {
      server.posts += 1
      if (server.failNext) {
        server.failNext = false
        return 502
      }
      server.unread = 0
      return 200
    }
    // One poll = the effect run with the latest unread count and newest diner message.
    const poll = async () => {
      if (!tracker.shouldRead('m9', server.unread)) return
      const status = await post()
      if (status !== 200) tracker.failed('m9')
    }
    await poll()
    expect([server.posts, server.unread]).toEqual([1, 2])
    await poll()
    expect([server.posts, server.unread]).toEqual([2, 0])
    await poll()
    await poll()
    expect(server.posts).toBe(2)
  })

  it('no second POST while one is in flight for the same message; a newer message is read again', () => {
    const tracker = createReadTracker()
    expect(tracker.shouldRead('m1', 1)).toBe(true)
    expect(tracker.shouldRead('m1', 1)).toBe(false)
    expect(tracker.shouldRead('m2', 1)).toBe(true)
    tracker.failed('m1') // a stale failure never re-arms an older message
    expect(tracker.shouldRead('m2', 1)).toBe(false)
    tracker.reset()
    expect(tracker.shouldRead('m2', 1)).toBe(true)
    expect(tracker.shouldRead(null, 3)).toBe(false)
  })
})
