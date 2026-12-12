/**
 * BOOK-001 W2: classifies a diner's free-text reply into one intent.
 * WAQ-017: the same call also answers a yes/no opt-out question (`optOut`).
 *
 * A Result, not `T | null`: the caller records WHY a call produced no label
 * (timeout vs safety block vs bad key), and every failure falls open to
 * today's reply (threat model R12). The adapter receives the message text
 * only, never the phone, name or member (R9).
 */
export const INTENT_LABELS = ['booking', 'loyalty', 'talk_to_staff', 'other'] as const
export type IntentLabel = (typeof INTENT_LABELS)[number]

/** WAQ-017: the opt-out question's two answers. */
export const OPT_OUT_LABELS = ['opt_out', 'no'] as const
export type OptOutLabel = (typeof OPT_OUT_LABELS)[number]

export type ClassifierFailure = 'no_key' | 'timeout' | 'safety' | 'http_error' | 'network' | 'parse'

/** Parsed per question: a malformed opt-out answer never costs the intent answer, and vice versa. */
export type OptOutAnswer = { ok: true; label: OptOutLabel; confidence: number } | { ok: false; reason: 'parse' }

/**
 * `optOut` is present whenever the API answered (2xx with a readable body),
 * even when the intent answer itself failed to parse. Absent = no answer.
 */
export type ClassifyResult =
  | { ok: true; label: IntentLabel; confidence: number; optOut?: OptOutAnswer }
  | { ok: false; reason: ClassifierFailure; optOut?: OptOutAnswer }

export interface IntentClassifierPort {
  classify(text: string): Promise<ClassifyResult>
}
