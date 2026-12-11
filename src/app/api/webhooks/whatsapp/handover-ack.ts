import { findMemberByPhone } from '@/infrastructure/supabase/repositories/member-repository'
import { getRestaurantPhoneNumberId } from '@/infrastructure/supabase/repositories/restaurant-repository'
import { sendTextMessage } from '@/infrastructure/whatsapp/messaging'
import { resolveLanguageForMember } from './resolve-language'
import { getSystemReply } from './system-replies'

/**
 * INBOX-001 O4: sends the one handover acknowledgement in the diner's language
 * (member preference → restaurant default), through the normal messaging port
 * so the inbox mirror records it as an automated message (R9). True when it
 * went out. The sending number is read when the caller does not have it.
 */
export function handoverAcknowledger(restaurantId: string, phone: string, phoneNumberId?: string): () => Promise<boolean> {
  return async () => {
    const [sender, member] = await Promise.all([
      phoneNumberId ?? getRestaurantPhoneNumberId(restaurantId),
      findMemberByPhone(restaurantId, phone),
    ])
    if (!sender) return false
    const language = await resolveLanguageForMember(member, restaurantId)
    const result = await sendTextMessage(sender, phone, getSystemReply('handoverAck', language))
    return result.ok === true
  }
}
