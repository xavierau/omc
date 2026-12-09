import type { AgentSilenceStore } from '@/domain/ports/agent-reply'
import type { InboxHandoverStore, InboxLogFn } from '@/domain/ports/inbox'
import { safeErrorText } from './inbox-cipher'

/**
 * INBOX-001 F1: the AI agent's handoff_to_staff tool hands the conversation to
 * staff in the inbox as well. The tool's only write is `silenceUntil`
 * (agent-tools.ts), so the worker's silence store is wrapped: it keeps the
 * agent's own silence row (the worker's latest-wins logic reads it) and also
 * sets inbox handover. Resolving the conversation clears both (migration 109).
 * An inbox write failure is logged (ids only) and never fails the tool.
 */
export function handoverAwareSilences(base: AgentSilenceStore, handover: InboxHandoverStore, log: InboxLogFn): AgentSilenceStore {
  return {
    isSilenced: (key, nowIso) => base.isSilenced(key, nowIso),
    purgeExpired: (nowIso) => base.purgeExpired(nowIso),
    async silenceUntil(key, untilIso) {
      await base.silenceUntil(key, untilIso)
      try {
        await handover.setHandover(key.restaurantId, key.phone, 'agent')
      } catch (err) {
        log('error', 'inbox.handover_set_failed', { restaurantId: key.restaurantId, error: safeErrorText(err) })
      }
    },
  }
}
