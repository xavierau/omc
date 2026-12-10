import { handOverOnContactUs } from '@/application/inbox/contact-us-handover'
import { toInboxPhone } from '@/domain/inbox/inbox-phone'
import { readAgentConfig } from '@/infrastructure/supabase/repositories/agent-config-repository'
import { inboxHandoverStore } from '@/infrastructure/supabase/repositories/inbox-conversation-repository'
import { handleContact } from './contact-handler'
import { handoverAcknowledger } from './handover-ack'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, data: unknown) => void

interface ContactUsContext {
  phoneNumberId: string
  phone: string
  restaurantId: string
  log: LogFn
}

async function readAgentMode(restaurantId: string) {
  const read = await readAgentConfig(restaurantId)
  return read.ok ? read.config.mode : null
}

/**
 * INBOX-001 O4 / AC-10b: the CONTACT route (typed keyword or tapped contact-us
 * row). With the restaurant's AI agent off, the diner is handed to staff with
 * one acknowledgement (handOverOnContactUs decides); otherwise, or when the
 * handover cannot be written, today's handleContact (Flow → web form →
 * redirect → help) runs unchanged.
 */
export async function handleContactUs(ctx: ContactUsContext) {
  const { phoneNumberId, phone, restaurantId, log } = ctx
  const phoneE164 = toInboxPhone(phone)
  if (phoneE164) {
    const outcome = await handOverOnContactUs(
      { restaurantId, phoneE164 },
      { readAgentMode, store: inboxHandoverStore, acknowledge: handoverAcknowledger(restaurantId, phoneE164, phoneNumberId), log }
    )
    if (outcome !== 'contact_flow') return
  }
  return handleContact(phoneNumberId, phone, restaurantId)
}
