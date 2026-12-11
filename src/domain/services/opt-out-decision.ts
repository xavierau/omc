/**
 * WAQ-017: what an opt-out answer from the classifier does (owner thresholds).
 *
 * >= 0.90 `opt_out` → unsubscribe from marketing (as STOP); 0.60–0.90 → ask
 * the diner to confirm, change nothing; anything else, including any failure,
 * → today's reply (fail open). Pure: zero I/O.
 */
import type { ClassifyResult } from '@/domain/ports/intent-classifier'
import type { ClassificationOutcome } from '@/domain/ports/inbound-classification'

export const OPT_OUT_ACT_THRESHOLD = 0.9
export const OPT_OUT_ASK_THRESHOLD = 0.6

export type OptOutRoute = 'unsubscribe' | 'ask' | 'none'

export function decideOptOut(result: ClassifyResult | undefined): OptOutRoute {
  const answer = result?.optOut
  if (!answer?.ok || answer.label !== 'opt_out') return 'none'
  if (answer.confidence >= OPT_OUT_ACT_THRESHOLD) return 'unsubscribe'
  return answer.confidence >= OPT_OUT_ASK_THRESHOLD ? 'ask' : 'none'
}

/** The classification row's outcome for an opt-out route; null = not an opt-out. */
export function optOutOutcome(route: OptOutRoute): ClassificationOutcome | null {
  if (route === 'unsubscribe') return 'opt_out'
  return route === 'ask' ? 'opt_out_asked' : null
}
