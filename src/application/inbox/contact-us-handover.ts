import { contactUsAction } from '@/domain/inbox/handover'
import type { AgentMode } from '@/domain/value-objects/agent-config'
import { safeErrorText } from './inbox-cipher'
import { startDinerHandover, type DinerHandoverDeps } from './start-diner-handover'

/**
 * INBOX-001 O4 / AC-10b: the one function that decides what contact-us does.
 * AI off (the agent mode the webhook checks before queueing the agent is
 * 'off') → hand the diner to staff with one acknowledgement, and no
 * Flow / web form / redirect. AI on (shadow or auto), or the setting cannot
 * be read → 'contact_flow': the caller runs today's handleContact. A handover
 * write error also returns 'contact_flow', so the diner is never left without
 * a reply (threat O4 pattern).
 */
export type ContactUsOutcome = 'handed_over' | 'already_handed_over' | 'contact_flow'

export interface ContactUsDeps extends DinerHandoverDeps {
  /** The restaurant's reply-agent mode; null when it cannot be read. */
  readAgentMode: (restaurantId: string) => Promise<AgentMode | null>
}

async function agentMode(restaurantId: string, deps: ContactUsDeps): Promise<AgentMode | null> {
  try {
    return await deps.readAgentMode(restaurantId)
  } catch (err) {
    deps.log('warn', 'inbox.contact_us_agent_read_failed', { restaurantId, error: safeErrorText(err) })
    return null
  }
}

export async function handOverOnContactUs(input: { restaurantId: string; phoneE164: string }, deps: ContactUsDeps): Promise<ContactUsOutcome> {
  if (contactUsAction(await agentMode(input.restaurantId, deps)) === 'contact_flow') return 'contact_flow'
  const outcome = await startDinerHandover({ ...input, reason: 'contact_us' }, deps)
  if (outcome === 'failed') return 'contact_flow'
  return outcome === 'started' ? 'handed_over' : 'already_handed_over'
}
