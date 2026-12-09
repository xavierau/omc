import { decideInboundReply, type InboundReplyDecision } from '@/domain/inbox/handover'
import type { InboxHandoverStore, InboxLogFn } from '@/domain/ports/inbox'
import { safeErrorText } from './inbox-cipher'
import { startDinerHandover } from './start-diner-handover'

/**
 * INBOX-001 R6 (O1): the webhook's handover gate. Reads the conversation's
 * handover state, asks the domain rule whether the bot may answer, and starts
 * the handover for a keyword. A failed read lets the bot reply (threat O4).
 * A keyword gets no bot reply; it gets the one acknowledgement only when this
 * message started the handover (O4), so a keyword while handed over, or a
 * failed write (logged), sends nothing. Logs carry ids only (R10).
 */
export interface HandoverGateInput {
  restaurantId: string
  phoneE164: string
  text: string | null
  isStop: boolean
}

export interface HandoverGateDeps {
  store: InboxHandoverStore
  /** O4: sends the handover acknowledgement; true when it went out. */
  acknowledge: () => Promise<boolean>
  log: InboxLogFn
}

async function readHandover(input: HandoverGateInput, deps: HandoverGateDeps): Promise<boolean | null> {
  try {
    return await deps.store.isHandoverActive(input.restaurantId, input.phoneE164)
  } catch (err) {
    deps.log('error', 'inbox.handover_lookup_failed', { restaurantId: input.restaurantId, error: safeErrorText(err) })
    return null
  }
}

export async function gateInboundReply(input: HandoverGateInput, deps: HandoverGateDeps): Promise<InboundReplyDecision> {
  const handoverActive = await readHandover(input, deps)
  const decision = decideInboundReply({ handoverActive, text: input.text, isStop: input.isStop })
  if (decision === 'start_handover') {
    await startDinerHandover({ restaurantId: input.restaurantId, phoneE164: input.phoneE164, reason: 'keyword' }, deps)
  }
  if (decision !== 'reply') deps.log('info', 'inbox.bot_silenced', { restaurantId: input.restaurantId, decision })
  return decision
}
