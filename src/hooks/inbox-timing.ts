'use client'

/**
 * INBOX-001 W2c (review nits 8, 9): two small timing rules of the inbox page,
 * kept pure so they are unit-tested with a fake clock.
 *
 * - The list shows a time for today's messages and a date otherwise, so its
 *   "now" must move: it ticks every minute (a page left open past midnight, or
 *   a laptop that slept, shows yesterday's rows as dates on the next tick).
 * - Mark-read is sent once per newest diner message. A POST that fails is
 *   forgotten, so the next poll sends it again; the badge clears once it lands.
 */
import { useEffect, useState } from 'react'

export const INBOX_CLOCK_MS = 60_000

/** Calls `onTick` with the current time every `intervalMs`; returns the stop function. */
export function startInboxClock(onTick: (now: Date) => void, intervalMs = INBOX_CLOCK_MS): () => void {
  const id = setInterval(() => onTick(new Date()), intervalMs)
  return () => clearInterval(id)
}

/** The list's "now", refreshed every minute. */
export function useInboxNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => startInboxClock(setNow), [])
  return now
}

export interface ReadTracker {
  /** True when a mark-read should be sent now (and records it as in flight). */
  shouldRead(newest: string | null, unread: number): boolean
  /** The POST for `newest` failed: the next poll tries again. */
  failed(newest: string): void
  reset(): void
}

export function createReadTracker(): ReadTracker {
  let upTo: string | null = null
  return {
    shouldRead(newest, unread) {
      if (!newest || unread === 0 || upTo === newest) return false
      upTo = newest
      return true
    },
    failed(newest) {
      if (upTo === newest) upTo = null
    },
    reset() {
      upTo = null
    },
  }
}
