import { decideInboundReply, type InboundReplyDecision } from '@/domain/inbox/handover'
import type { InboxHandoverStore, InboxLogFn } from '@/domain/ports/inbox'
import { safeErrorText } from './inbox-cipher'

/**
 * INBOX-001 R6 (O1): the webhook's handover gate. Reads the conversation's
 * handover state, asks the domain rule whether the bot may answer, and starts
 * the handover for a keyword. A failed read lets the bot reply (threat O4);
 * a failed keyword write is logged and the keyword still gets no reply.
 * Logs carry ids only (R10).
 */
export interface HandoverGateInput {
  restaurantId: string
  phoneE164: string
  text: string | null
  isStop: boolean
}

async function readHandover(input: HandoverGateInput, store: InboxHandoverStore, log: InboxLogFn): Promise<boolean | null> {
  try {
    return await store.isHandoverActive(input.restaurantId, input.phoneE164)
  } catch (err) {
    log('error', 'inbox.handover_lookup_failed', { restaurantId: input.restaurantId, error: safeErrorText(err) })
    return null
  }
}

export async function gateInboundReply(input: HandoverGateInput, store: InboxHandoverStore, log: InboxLogFn): Promise<InboundReplyDecision> {
  const handoverActive = await readHandover(input, store, log)
  const decision = decideInboundReply({ handoverActive, text: input.text, isStop: input.isStop })
  if (decision === 'start_handover') {
    try {
      await store.setHandover(input.restaurantId, input.phoneE164, 'keyword')
    } catch (err) {
      log('error', 'inbox.handover_set_failed', { restaurantId: input.restaurantId, error: safeErrorText(err) })
    }
  }
  if (decision !== 'reply') log('info', 'inbox.bot_silenced', { restaurantId: input.restaurantId, decision })
  return decision
}
