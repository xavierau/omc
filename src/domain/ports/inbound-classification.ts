/**
 * BOOK-001 W2: one row per classified inbound message (spec AC-7, R17).
 * No text column by design. `duplicate` means this wamid was recorded
 * before (a webhook retry) and carries the outcome stored then (null when it
 * could not be read), so the caller replies again only if it never did
 * (BOOK-012 r2).
 *
 * WAQ-017: every restaurant's classified messages are recorded, with the
 * opt-out answer for threshold tuning; `opt_out` = unsubscribed on the
 * model's word, `opt_out_asked` = the confirm buttons were sent.
 */
import type { IntentLabel, OptOutLabel } from './intent-classifier'

export type ClassificationOutcome = 'booking_reply' | 'fallback' | 'error' | 'opt_out' | 'opt_out_asked'

export interface InboundClassificationRow {
  restaurantId: string
  messageId: string
  label: IntentLabel | null
  confidence: number | null
  outcome: ClassificationOutcome
  /** WAQ-017 (migration 116). Undefined = not written (column default null). */
  optOutLabel?: OptOutLabel | null
  optOutConfidence?: number | null
}

export type RecordClassificationResult =
  | { status: 'recorded' }
  | { status: 'duplicate'; earlierOutcome: ClassificationOutcome | null }
  | { status: 'failed' }

/** Never throws: a failed record must not cost the diner their reply. */
export interface InboundClassificationStore {
  record(row: InboundClassificationRow): Promise<RecordClassificationResult>
}
