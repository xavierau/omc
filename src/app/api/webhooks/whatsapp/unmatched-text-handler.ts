/**
 * Genuinely unmatched text (no keyword; receipt and opt-in YES/NO claimed
 * nothing): the opt-out check, the booking router, the reply agent, then
 * today's fallback menu.
 *
 * WAQ-017: the opt-out check runs for every restaurant. An opt-out (Route 1)
 * or its confirm question (Route 2) replaces the agent queue and the menu;
 * when the booking router also has a Book now reply, the opt-out message goes
 * first and Book now after it. One classification and one row per message
 * (ClassificationSession); without an opt-out everything is as before. A
 * webhook retry of a message that already got an opt-out reply sends nothing
 * new (review F1).
 */
import { optOutOutcome } from '@/domain/services/opt-out-decision'
import type { BookingIntentDecision } from '@/application/booking/route-booking-intent'
import { isOptOutOutcome, type OptOutAssessment, type OptOutOutcome } from '@/application/opt-out/assess-opt-out'
import type { RecordClassificationResult } from '@/domain/ports/inbound-classification'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'
import { decideBookingReply, sendBookingReply } from './book-handler'
import { agentOwnsBookings, maybeQueueAgentReply } from './agent-handler'
import { handleUnknown } from './unknown-help-handlers'
import { replyToOptOut, replyToOptOutRetry, type InboundClassification } from './opt-out-handler'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, data: unknown) => void

export interface UnmatchedTextContext {
  message: KapsoMessage
  restaurantId: string
  phone: string
  phoneNumberId: string
  log: LogFn
  classification: InboundClassification | null
}

const NO_OPT_OUT: OptOutAssessment = { route: 'none', member: null }
const NO_BOOKING: BookingIntentDecision = { kind: 'fallback' }

export async function dispatchUnmatchedText(ctx: UnmatchedTextContext) {
  const session = ctx.classification?.session ?? null
  const optOut = (await ctx.classification?.optOut.assess()) ?? NO_OPT_OUT
  session?.overrideOutcome(optOutOutcome(optOut.route))

  // AGENT-004: no booking classifier when the auto agent owns bookings.
  const booking = (await agentOwnsBookings(ctx)) ? NO_BOOKING : await decideBookingReply(ctx, session)
  const recorded = (await session?.recordIfClassified(ctx.restaurantId, ctx.message.messageId)) ?? null

  const earlier = await earlierOptOutReply(ctx, recorded)
  if (earlier) return replyToOptOutRetry(ctx, optOut, earlier)

  if (optOut.route !== 'none') {
    await replyToOptOut(ctx, optOut)
    if (booking.kind === 'booking_reply') await sendBookingReply(ctx, booking.target)
    return
  }
  if (booking.kind === 'booking_reply') {
    await sendBookingReply(ctx, booking.target)
    return
  }
  if (booking.kind === 'duplicate') return

  // AGENT-001 (R1): text the booking router declined goes to the reply agent
  // (stored + queued, no model call here). Auto mode answers from the worker,
  // so the fallback menu is skipped; off and shadow keep it.
  if (await maybeQueueAgentReply(ctx)) return
  return handleUnknown(ctx.phoneNumberId, ctx.phone, ctx.restaurantId)
}

/**
 * The opt-out reply this wamid already got: from the row collision when this
 * delivery classified, else (an opted-out member is never classified) from a
 * lookup of the stored row.
 */
async function earlierOptOutReply(
  ctx: UnmatchedTextContext,
  recorded: RecordClassificationResult | null
): Promise<OptOutOutcome | null> {
  if (recorded?.status === 'duplicate') return isOptOutOutcome(recorded.earlierOutcome) ? recorded.earlierOutcome : null
  if (recorded) return null
  return (await ctx.classification?.optOut.earlierOptOutOutcome()) ?? null
}
