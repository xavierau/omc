import { getRestaurantPhoneNumberId } from '@/infrastructure/supabase/repositories/restaurant-repository'
import { withBotSendsSuppressed } from '@/infrastructure/whatsapp/send-suppression'
import { PhoneNumber } from '@/domain/value-objects/phone-number'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'
import { handleContactFormSubmission } from './contact-form-handler'
import { maybeHandleBookingConfirmCode } from './booking-confirm-code-handler'
import { handleReceiptImage } from './join-and-image-handlers'
import { resolveRoute } from './route-resolver'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, data: unknown) => void
type StateHandler = 'flow_submission' | 'booking_confirm_code' | 'receipt_image'

/**
 * INBOX-001 W2c F3 (owner rule O1): a message on a conversation handed over to
 * staff gets no bot reply, but what it CHANGES must not be lost. The three
 * handlers that change state run as in dispatchRoute, in the same order: a
 * WhatsApp Flow submission, a booking confirm code, a receipt image. Every
 * outbound bot message they make is refused at the automated port
 * (send-suppression.ts), so no reply, template or ack reaches the diner. Any
 * other message only produces a reply and stays blocked. Logs carry ids only.
 */
export async function runStateHandlersSilently(message: KapsoMessage, restaurantId: string, log: LogFn): Promise<void> {
  const { result: handler, suppressed } = await withBotSendsSuppressed(() => runStateHandler(message, restaurantId, log))
  if (handler) log('info', 'inbox.state_handler_ran', { restaurantId, messageId: message.messageId, handler, suppressedSends: suppressed })
}

async function runStateHandler(message: KapsoMessage, restaurantId: string, log: LogFn): Promise<StateHandler | null> {
  const phone = PhoneNumber.create(message.from).value
  if (message.flowResponse) {
    const phoneNumberId = await getRestaurantPhoneNumberId(restaurantId)
    await handleContactFormSubmission({ message, restaurantId, phoneNumberId, phone, log })
    return 'flow_submission'
  }
  if (await maybeHandleBookingConfirmCode(message, restaurantId, phone, log)) return 'booking_confirm_code'
  if (resolveRoute(message.text ?? '', message.type).route !== 'receipt-image') return null
  const phoneNumberId = await getRestaurantPhoneNumberId(restaurantId)
  await handleReceiptImage(phoneNumberId, phone, restaurantId, message.imageUrl, message.imageId)
  return 'receipt_image'
}
