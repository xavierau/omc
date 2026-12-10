import type { DinerHandoverReason } from '@/domain/inbox/handover'
import type { InboxHandoverStore, InboxLogFn } from '@/domain/ports/inbox'
import { safeErrorText } from './inbox-cipher'

/**
 * INBOX-001 O4: a handover the diner starts (contact-us with the AI off, or a
 * handover keyword). The store's write is atomic and says whether this call
 * moved the conversation to "awaiting staff"; only that call sends the one
 * acknowledgement, so two quick taps, or a tap plus a keyword, send one.
 * A write error is 'failed' (the caller decides the fallback); an ack that
 * does not go out is logged and the handover stands. Logs carry ids only (R10).
 */
export type DinerHandoverOutcome = 'started' | 'already' | 'failed'

export interface DinerHandoverInput {
  restaurantId: string
  phoneE164: string
  reason: DinerHandoverReason
}

export interface DinerHandoverDeps {
  store: Pick<InboxHandoverStore, 'startHandover'>
  /** Sends the acknowledgement through the normal (mirrored) messaging port; true when it went out. */
  acknowledge: () => Promise<boolean>
  log: InboxLogFn
}

async function acknowledge(input: DinerHandoverInput, deps: DinerHandoverDeps): Promise<void> {
  const sent = await deps.acknowledge().catch(() => false)
  if (!sent) deps.log('error', 'inbox.handover_ack_failed', { restaurantId: input.restaurantId, reason: input.reason })
}

export async function startDinerHandover(input: DinerHandoverInput, deps: DinerHandoverDeps): Promise<DinerHandoverOutcome> {
  let started: boolean
  try {
    started = await deps.store.startHandover(input.restaurantId, input.phoneE164, input.reason)
  } catch (err) {
    deps.log('error', 'inbox.handover_set_failed', { restaurantId: input.restaurantId, reason: input.reason, error: safeErrorText(err) })
    return 'failed'
  }
  if (!started) return 'already'
  await acknowledge(input, deps)
  return 'started'
}
