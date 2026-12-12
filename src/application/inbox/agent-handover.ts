import type { AgentConversationKey } from '@/domain/ports/agent-reply'
import type { InboxHandoverStore, InboxLogFn } from '@/domain/ports/inbox'
import { safeErrorText } from './inbox-cipher'
import type { InboxEnabled } from './inbox-switch'

/**
 * INBOX-001 F1: the AI agent's handoff_to_staff tool hands the conversation to
 * staff in the inbox as well, but only in a run whose effective mode is auto
 * (W2c, review 1): a shadow run sends the diner nothing, so it keeps writing
 * only the agent's own silence row and the real bot keeps answering. The
 * worker calls this after the silence row is written (process-agent-reply.ts).
 * Resolving the conversation clears both (migration 109). An inbox write
 * failure is logged (ids only) and never fails the tool. W2d (spec O7): a
 * restaurant whose inbox is switched off keeps only the silence row.
 */
export function agentInboxHandover(
  handover: InboxHandoverStore,
  log: InboxLogFn,
  inboxEnabled: InboxEnabled
): (key: AgentConversationKey) => Promise<void> {
  return async (key) => {
    if (!(await inboxEnabled(key.restaurantId, log))) return
    try {
      await handover.setHandover(key.restaurantId, key.phone, 'agent')
    } catch (err) {
      log('error', 'inbox.handover_set_failed', { restaurantId: key.restaurantId, error: safeErrorText(err) })
    }
  }
}
