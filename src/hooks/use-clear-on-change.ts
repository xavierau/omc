'use client'

/**
 * INBOX-002 W2 r2 (review F5, F6): a refusal or notice on screen goes stale
 * only when the conversation it was shown against changes, never on a mere
 * re-render or a failed refresh. The conversation's key is recorded when the
 * message first shows; the message is cleared once the key differs.
 */
import { useEffect, useRef } from 'react'

export interface StaleStep {
  /** The key recorded while the message shows; null while none shows. */
  seen: string | null
  stale: boolean
}

export function staleStep(seen: string | null, showing: boolean, key: string): StaleStep {
  if (!showing) return { seen: null, stale: false }
  if (seen === null) return { seen: key, stale: false }
  return seen === key ? { seen, stale: false } : { seen: null, stale: true }
}

/** Calls `clear` once the conversation `key` differs from the one the message was first shown against. */
export function useClearOnChange(showing: boolean, key: string, clear: () => void) {
  const seen = useRef<string | null>(null)
  useEffect(() => {
    const step = staleStep(seen.current, showing, key)
    seen.current = step.seen
    if (step.stale) clear()
  }, [showing, key, clear])
}
