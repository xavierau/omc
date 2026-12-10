import { getRestaurantPhoneNumberId } from '@/infrastructure/supabase/repositories/restaurant-repository'
import { findMemberByPhone } from '@/infrastructure/supabase/repositories/member-repository'
import { findPendingReceipt } from '@/infrastructure/supabase/repositories/receipt-repository'
import { withBotSendsSuppressed } from '@/infrastructure/whatsapp/send-suppression'
import { PhoneNumber } from '@/domain/value-objects/phone-number'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'
import { handleContactFormSubmission } from './contact-form-handler'
import { maybeHandleBookingConfirmCode } from './booking-confirm-code-handler'
import { handleOptinConfirmation, handleOptinRejection } from './optin-confirmation'
import { handleResubscribe } from './member-handlers'
import { resolveRoute } from './route-resolver'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, data: unknown) => void
type StateHandler = 'flow_submission' | 'booking_confirm_code' | 'optin_reply' | 'resubscribe'

/**
 * INBOX-001 W2c F3, W2e (owner rule O1, code review r2 #2 ruling): a message on
 * a conversation handed over to staff gets no bot reply, but a one-shot state
 * change that needs no reply must not be lost. These run as in dispatchRoute,
 * in the same order: a WhatsApp Flow submission, a booking confirm code, a
 * YES/NO to an outstanding opt-in prompt, and (W2f, spec Q1 mirrored from
 * STOP) WAQ-015's START / 訂閱 / 重新訂閱 resubscribe. Every bot message they make is
 * refused at the automated port (send-suppression.ts). Anything whose value is
 * a dialogue with the bot stays blocked and is left to staff: a receipt image
 * (no receipt row, it is only the inbound inbox message), a receipt YES/NO or
 * amount, JOIN, CLAIM. Logs carry ids only.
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
  if (await recordOptinReply(message, restaurantId, phone)) return 'optin_reply'
  return (await recordResubscribe(message, restaurantId, phone)) ? 'resubscribe' : null
}

/** W2f: WAQ-015's resubscribe as in dispatchByRoute; its reply is refused by the suppression scope. */
async function recordResubscribe(message: KapsoMessage, restaurantId: string, phone: string): Promise<boolean> {
  if (resolveRoute(message.text ?? '', message.type).route !== 'START') return false
  await handleResubscribe(await getRestaurantPhoneNumberId(restaurantId), phone, restaurantId, message.messageId)
  return true
}

/**
 * WONB-007 opt-in YES/NO with the bot's thank-you suppressed. Receipt
 * confirmation wins YES/NO in dispatchConfirmation (Q-G), so while a receipt
 * waits for confirmation the reply is the receipt's: it stays blocked and the
 * consent is not touched.
 */
async function recordOptinReply(message: KapsoMessage, restaurantId: string, phone: string): Promise<boolean> {
  const route = resolveRoute(message.text ?? '', message.type).route
  if (route !== 'YES' && route !== 'NO') return false
  if (await receiptAwaitsConfirmation(restaurantId, phone)) return false
  const ctx = { phoneNumberId: await getRestaurantPhoneNumberId(restaurantId), phone, restaurantId }
  return route === 'YES' ? handleOptinConfirmation(ctx) : handleOptinRejection(ctx)
}

async function receiptAwaitsConfirmation(restaurantId: string, phone: string): Promise<boolean> {
  const member = await findMemberByPhone(restaurantId, phone)
  return member !== null && (await findPendingReceipt(member.id)) !== null
}
