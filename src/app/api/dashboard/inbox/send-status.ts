import type { StaffSendOutcome } from '@/application/inbox/send-staff-message'
import type { InboxPostResult } from './inbox-http'

/** R14 / AC-8: 200 sent; 422 window_closed (Meta 131047); 502 any other provider failure. The message is returned either way. */
export function sendOutcomeResponse(outcome: StaffSendOutcome): InboxPostResult {
  if (outcome.ok) return { status: 200, body: { message: outcome.message } }
  const status = outcome.code === 'window_closed' ? 422 : 502
  return { status, body: { error: outcome.code, providerError: outcome.message.statusError, message: outcome.message } }
}
