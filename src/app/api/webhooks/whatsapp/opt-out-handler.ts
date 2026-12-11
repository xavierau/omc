/**
 * WAQ-017: the chat side of the model opt-out check.
 *
 * - `startInboundClassification`: one per text message (routeMessage). The
 *   booking router and the opt-out check share its session, so a message
 *   costs at most one Decisions call and one classification row.
 * - `replyToOptOut`: Route 1 (>= 0.90) runs the WAQ-015 STOP unsubscribe
 *   (marketing only, same reply); Route 2 (0.60–0.90) changes nothing and
 *   asks with two reply buttons. The 'stop' button's id is STOP, so a tap
 *   runs the same unsubscribe as typing STOP.
 * - `handleKeepPromotions`: the 'No, thanks' tap; a reply, no writes.
 */
import { sendInteractiveButtons, sendTextMessage } from '@/infrastructure/whatsapp/messaging'
import { findMemberByPhone } from '@/infrastructure/supabase/repositories/member-repository'
import { Language } from '@/domain/value-objects/language'
import { PhoneNumber } from '@/domain/value-objects/phone-number'
import { inboundBookingDeps } from '@/application/booking/inbound-booking-deps'
import type { BookingLogFn } from '@/application/booking/route-booking-intent'
import { ClassificationSession } from '@/application/opt-out/classification-session'
import { OptOutAssessor, type OptOutAssessment, type OptOutMember } from '@/application/opt-out/assess-opt-out'
import { optOutDeps } from '@/application/opt-out/opt-out-deps'
import type { RecordClassificationResult } from '@/domain/ports/inbound-classification'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'
import { handleUnsubscribe } from './member-handlers'
import { resolveLanguageForMember } from './resolve-language'

/** The 'No, thanks' button id; resolveRoute maps it to KEEP_PROMOS. */
export const KEEP_PROMOS_BUTTON_ID = 'KEEP_PROMOS'

const COPY = {
  ask: {
    en: 'Do you want to stop receiving our promotions? Your points and rewards are not affected.',
    zh: '你係咪想停止接收推廣訊息？你嘅會員積分同獎賞不受影響。',
  },
  stopButton: { en: 'Stop promotions', zh: '停止推廣訊息' },
  keepButton: { en: 'No, thanks', zh: '不用，謝謝' },
  kept: { en: "OK, you'll keep getting our promotions.", zh: '好的，你會繼續收到我哋嘅推廣。' },
} as const

export interface InboundClassification {
  session: ClassificationSession
  optOut: OptOutAssessor
}

export function startInboundClassification(
  message: KapsoMessage,
  restaurantId: string,
  log: BookingLogFn
): InboundClassification | null {
  if (message.type !== 'text') return null
  const booking = inboundBookingDeps(log)
  const session = new ClassificationSession(booking.classifier, booking.classifications)
  const optOut = new OptOutAssessor(optOutDeps(session, log), {
    restaurantId,
    phone: PhoneNumber.create(message.from).value,
    messageId: message.messageId,
    messageType: message.type,
    text: message.text ?? '',
  })
  return { session, optOut }
}

export interface OptOutReplyContext {
  restaurantId: string
  phone: string
  phoneNumberId: string
}

async function langFor(member: OptOutMember | null, restaurantId: string): Promise<'en' | 'zh'> {
  const language = await resolveLanguageForMember(member, restaurantId)
  return language.equals(Language.EN) ? 'en' : 'zh'
}

/**
 * A webhook retry never asks twice; a retried Route 1 runs the unsubscribe
 * again (its writes are idempotent) so an opt-out is never lost.
 */
export async function replyToOptOut(
  ctx: OptOutReplyContext,
  assessment: OptOutAssessment,
  recorded: RecordClassificationResult | null
): Promise<void> {
  if (assessment.route === 'unsubscribe') {
    await handleUnsubscribe(ctx.phoneNumberId, ctx.phone, ctx.restaurantId)
    return
  }
  if (assessment.route !== 'ask') return
  if (recorded?.status === 'duplicate' && recorded.earlierOutcome === 'opt_out_asked') return
  const lang = await langFor(assessment.member, ctx.restaurantId)
  await sendInteractiveButtons(ctx.phoneNumberId, ctx.phone, COPY.ask[lang], [
    { id: 'STOP', title: COPY.stopButton[lang] },
    { id: KEEP_PROMOS_BUTTON_ID, title: COPY.keepButton[lang] },
  ])
}

export async function handleKeepPromotions(phoneNumberId: string, phone: string, restaurantId: string) {
  const member = await findMemberByPhone(restaurantId, phone)
  const lang = await langFor(member, restaurantId)
  return sendTextMessage(phoneNumberId, phone, COPY.kept[lang])
}
