import { gateInboundReply } from '@/application/inbox/handover-gate'
import { inboundGateFor, type InboundGate } from '@/domain/inbox/handover'
import { toInboxPhone } from '@/domain/inbox/inbox-phone'
import { inboxHandoverStore } from '@/infrastructure/supabase/repositories/inbox-conversation-repository'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'
import { handoverAcknowledger } from './handover-ack'
import { recordUnsubscribe } from './member-handlers'
import { resolveRoute } from './route-resolver'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, data: unknown) => void

/**
 * INBOX-001 R6 (O1, F1, F4): may the bot answer this inbound message? Checked
 * once at the top of routeMessage, after the inbound row is stored (route.ts)
 * and the service window bumped, before every route and every side-effect
 * send. `reply`: normal routing. `state_only` while the conversation is handed
 * over to staff: only the state-changing handlers run, with every bot message
 * suppressed (W2c F3). `none` for STOP while handed over (recorded here, no
 * confirmation) and for a handover keyword, which starts the handover and,
 * when it did, gets the one acknowledgement (O4). Scheduled sends
 * (campaigns, reminders) never pass here.
 */
export async function inboundGate(message: KapsoMessage, restaurantId: string, log: LogFn): Promise<InboundGate> {
  const phoneE164 = toInboxPhone(message.from)
  if (!phoneE164) return 'reply'
  const decision = await gateInboundReply(
    {
      restaurantId,
      phoneE164,
      text: message.type === 'text' ? (message.text ?? null) : null,
      isStop: resolveRoute(message.text ?? '', message.type).route === 'STOP',
    },
    { store: inboxHandoverStore, acknowledge: handoverAcknowledger(restaurantId, phoneE164), log }
  )
  if (decision === 'record_stop_only') await recordUnsubscribe(phoneE164, restaurantId)
  return inboundGateFor(decision)
}
