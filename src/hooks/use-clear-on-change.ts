'use client'

/**
 * INBOX-002 W2 r2 (review F5, F6): a refusal or notice on screen goes stale
 * only when the conversation it was shown against changes, never on a mere
 * re-render or a failed refresh. The conversation's key is recorded when the
 * message first shows; the message is cleared once the key differs.
 * W2 r3 N4: and only when the new state is one the message no longer
 * describes (`settled`). A change that shows the very thing the message
 * reports (another holder, resolved) moves the recorded key on and keeps it.
 */
import { useEffect, useRef } from 'react'

export interface StaleStep {
  /** The key recorded while the message shows; null while none shows. */
  seen: string | null
  stale: boolean
}

export interface ClearWatch {
  /** A message that may go stale is on screen. */
  showing: boolean
  /** What the message was shown against (holder, resolved). */
  key: string
  /** The conversation is now in a state where the message no longer applies. */
  settled: boolean
}

export function staleStep(seen: string | null, now: ClearWatch): StaleStep {
  if (!now.showing) return { seen: null, stale: false }
  if (seen === null || seen === now.key) return { seen: now.key, stale: false }
  return now.settled ? { seen: null, stale: true } : { seen: now.key, stale: false }
}

/** Calls `clear` once the conversation differs from the one the message was first shown against and is settled. */
export function useClearOnChange({ showing, key, settled }: ClearWatch, clear: () => void) {
  const seen = useRef<string | null>(null)
  useEffect(() => {
    const step = staleStep(seen.current, { showing, key, settled })
    seen.current = step.seen
    if (step.stale) clear()
  }, [showing, key, settled, clear])
}
