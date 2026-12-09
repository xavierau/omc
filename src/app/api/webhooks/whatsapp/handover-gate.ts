import { gateInboundReply } from '@/application/inbox/handover-gate'
import { botMaySendReply } from '@/domain/inbox/handover'
import { toInboxPhone } from '@/domain/inbox/inbox-phone'
import { inboxHandoverStore } from '@/infrastructure/supabase/repositories/inbox-conversation-repository'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'
import { recordUnsubscribe } from './member-handlers'
import { resolveRoute } from './route-resolver'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, data: unknown) => void

/**
 * INBOX-001 R6 (O1, F1, F4): may the bot answer this inbound message? Checked
 * once at the top of routeMessage, after the inbound row is stored (route.ts)
 * and the service window bumped, before every route and every side-effect
 * send. False while the conversation is handed over to staff (nothing of any
 * kind is sent; STOP is still recorded) and for a handover keyword, which
 * starts the handover. Scheduled sends (campaigns, reminders) never pass here.
 */
export async function botMayReply(message: KapsoMessage, restaurantId: string, log: LogFn): Promise<boolean> {
  const phoneE164 = toInboxPhone(message.from)
  if (!phoneE164) return true
  const decision = await gateInboundReply(
    {
      restaurantId,
      phoneE164,
      text: message.type === 'text' ? (message.text ?? null) : null,
      isStop: resolveRoute(message.text ?? '', message.type).route === 'STOP',
    },
    inboxHandoverStore,
    log
  )
  if (decision === 'record_stop_only') await recordUnsubscribe(phoneE164, restaurantId)
  return botMaySendReply(decision)
}
