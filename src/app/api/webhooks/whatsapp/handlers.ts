import {
  getRestaurantPhoneNumberId,
  getReplyConfig,
} from '@/infrastructure/supabase/repositories/restaurant-repository'
import { findMemberByPhone } from '@/infrastructure/supabase/repositories/member-repository'
import type { ReplyFeatureKey } from '@/domain/services/reply-config'
import { maskPhone } from '@/infrastructure/logging/logger'
import { PhoneNumber } from '@/domain/value-objects/phone-number'
import { handleRedeem, handleUnsubscribe, handleResubscribe, handleRewards, handleRewardRedeem } from './member-handlers'
import { handleClaim } from './claim-handler'
import {
  maybeHandleLanguageCommand,
  maybeDetectLanguageForExistingMember,
} from './language-handler'
import { resolveRoute, type RouteResult, type ResolvedRoute } from './route-resolver'
import type { KapsoMessage } from '@/infrastructure/whatsapp/webhooks'
import { handleHelp, handleUnknown } from './unknown-help-handlers'
import { handleContact } from './contact-handler'
import { handleContactUs } from './contact-us-handler'
import { handleContactFormSubmission } from './contact-form-handler'
import { handleBookCommand } from './book-handler'
import { maybeHandleBookingConfirmCode } from './booking-confirm-code-handler'
import { dispatchUnmatchedText } from './unmatched-text-handler'
import { dispatchMediaAsText } from './media-routing'
import { handleKeepPromotions, startInboundClassification, type InboundClassification } from './opt-out-handler'
import { mayReachUnmatchedText } from './reaches-unmatched-text'
import { handleMyCard } from './my-card-handler'
import { handleJoin, handleReceiptImage, handlePoints } from './join-and-image-handlers'
import { handleReceiptConfirmation } from './receipt-confirmation'
import { bumpServiceWindow } from './service-window'
import { restoreMemberReachability } from '@/application/restore-member-reachability'
import { maybePromptOptin } from './optin-prompt'
import { inboundGate } from './handover-gate'
import { runStateHandlersSilently } from './handover-state-handlers'
import {
  handleOptinConfirmation,
  handleOptinRejection,
} from './optin-confirmation'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, data: unknown) => void
const noop: LogFn = () => {}

/** INBOX-001 W2d (spec O7): the restaurant's inbox switch, read once per webhook POST (route.ts). Absent = OFF. */
export interface RouteOptions {
  inboxOn?: boolean
  /**
   * INBOX-003 D4 (AC-6, R10): provider message ids of the pilot photos / voice
   * notes the inbox handed to the media job; the job routes them. Honoured only
   * with inboxOn, so a non-pilot restaurant routes exactly as before.
   */
  mediaDeferred?: ReadonlySet<string>
  /**
   * W1a-fix1 F1: the pilot photos / voice notes whose job could NOT be handed
   * off, with their caption: the webhook routes them (a photo as unmatched text).
   */
  mediaFallback?: ReadonlyMap<string, { caption: string | null }>
}

export async function routeMessage(message: KapsoMessage, restaurantId: string, log: LogFn = noop, options: RouteOptions = {}) {
  const inboxOn = options.inboxOn === true
  // WAQ-008: every inbound bumps the customer-service window. See
  // `service-window.ts` — the window is anchored on the user's webhook
  // `timestamp`, not server-receive time, and failure is non-fatal.
  await bumpServiceWindow(message, restaurantId, log)

  // MEM-004: an inbound message proves the contact is reachable again — clear
  // members.unreachable_at (131026). Never throws; runs before any early return.
  await restoreMemberReachability(
    {
      restaurantId,
      phoneE164: PhoneNumber.create(message.from).value,
      messageType: message.type,
    },
    log
  )

  // INBOX-001 R6 (O1): while the conversation is handed over to staff, nothing
  // below runs — no opt-in prompt, language reply, route or agent. STOP is
  // still recorded. A handover keyword starts the handover and gets no reply.
  // W2c F3: the state-changing handlers still run, every bot message suppressed
  // (W2f: START / 訂閱 / 重新訂閱 resubscribes there, silently).
  // W2d: inbox switched off → no gate at all (handover keywords are plain text).
  const gate = inboxOn ? await inboundGate(message, restaurantId, log) : 'reply'
  if (gate === 'state_only') return runStateHandlersSilently(message, restaurantId, log)
  if (gate === 'none') return

  // WAQ-017: one shared classification per text message (opt-out check +
  // booking router), created only past the handover gate (no model calls there).
  const classification = startInboundClassification(message, restaurantId, log)

  // WONB-007: side-effect alongside dispatchRoute. Sends an opt-in
  // confirmation template for the first qualifying inbound from a member
  // without strong marketing consent. Never throws — failure is logged
  // and the regular dispatch continues. WAQ-017: never on an opt-out request;
  // the check classifies only text that can reach the unmatched path (F2).
  const preempt = classification && mayReachUnmatchedText(message)
    ? () => classification.optOut.preemptsOptinPrompt()
    : undefined
  await maybePromptOptin(message, restaurantId, log, preempt)

  if (await maybeHandleLanguageCommand(message, restaurantId)) return

  // INBOX-003 D4: a pilot photo / voice note is not dispatched here (no receipt
  // path, no '[audio message]' text): the media job calls the routing port once
  // it has stored the media (or failed to).
  if (inboxOn && options.mediaDeferred?.has(message.messageId)) {
    log('info', 'handler.media_deferred', { messageId: message.messageId, type: message.type })
    return
  }
  // W1a-fix1 F1: a pilot photo with no job is routed here, as the unmatched
  // chain on its caption or stand-in, never the receipt path (AC-6). A pilot
  // voice note with no job falls through to today's routing.
  if (inboxOn && message.type === 'image') return routePilotPhoto(message, restaurantId, log, options)

  // Preload the member ONCE for text messages so silent script-based
  // detection below reuses the row instead of issuing a second query.
  // Non-text messages never trigger silent-detect, so skip the lookup.
  const preloadedMember = message.type === 'text'
    ? await findMemberByPhone(restaurantId, PhoneNumber.create(message.from).value)
    : null

  const result = await dispatchRoute(message, restaurantId, log, { inboxOn, classification })

  // Silent script-based detection runs AFTER routing so it can never block
  // the primary flow. Only persists when the pre-loaded member exists and
  // has no preferred_language set.
  try {
    await maybeDetectLanguageForExistingMember(
      preloadedMember,
      restaurantId,
      message.type === 'text' ? message.text : null
    )
  } catch (err) {
    log('warn', 'handler.language_detection_failed', { error: String(err) })
  }

  return result
}

async function routePilotPhoto(message: KapsoMessage, restaurantId: string, log: LogFn, options: RouteOptions) {
  log('info', 'handler.media_fallback', { messageId: message.messageId, type: message.type })
  const caption = options.mediaFallback?.get(message.messageId)?.caption ?? null
  const phoneNumberId = await getRestaurantPhoneNumberId(restaurantId)
  const input = { restaurantId, messageId: message.messageId, phone: message.from, phoneNumberId, kind: 'image' as const, caption, timestamp: message.timestamp }
  return dispatchMediaAsText(input, log)
}

interface DispatchOptions {
  inboxOn: boolean
  classification: InboundClassification | null
}

async function dispatchRoute(message: KapsoMessage, restaurantId: string, log: LogFn, options: DispatchOptions) {
  const text = message.text ?? ''
  const phone = PhoneNumber.create(message.from).value
  const phoneNumberId = await getRestaurantPhoneNumberId(restaurantId)

  // REPLY-005: a WhatsApp Flow submission carries a structured payload, not
  // free text — route it before `resolveRoute` (pure (text,type) classifier;
  // a structured object has no place in its signature, AD-7).
  if (message.flowResponse) {
    return handleContactFormSubmission({ message, restaurantId, phoneNumberId, phone, log })
  }

  // BOOK-003 (R31): an agent booking's confirm code from the booking phone
  // wins over every text route (receipt YES/NO included). Anything that does
  // not promote a booking falls through to today's routing unchanged.
  if (await maybeHandleBookingConfirmCode(message, restaurantId, phone, log)) return

  const resolved = resolveRoute(text, message.type)
  log('info', 'handler.route', { route: resolved.route, phone: maskPhone(phone) })

  return dispatchByRoute({ resolved, message, restaurantId, phone, phoneNumberId, log, ...options })
}

interface DispatchContext {
  resolved: RouteResult
  message: KapsoMessage
  restaurantId: string
  phone: string
  phoneNumberId: string
  log: LogFn
  inboxOn: boolean
  classification: InboundClassification | null
}

// REPLY-003: routes whose function a tenant can switch off. A disabled function
// falls through to the "didn't understand" reply instead of its real handler.
// Note the split: bare REDEEM / 兌換 ("view rewards") is a rewards route, while
// REDEEM <code> ("use a coupon") is REDEEM_CODE.
const ROUTE_FEATURE: Partial<Record<ResolvedRoute, ReplyFeatureKey>> = {
  POINTS: 'points',
  REWARDS: 'rewards',
  REDEEM: 'rewards',
  REWARD_REDEEM: 'rewards',
  REDEEM_CODE: 'redeem',
  MY_CARD: 'card',
}

async function dispatchByRoute(ctx: DispatchContext) {
  const { resolved, message, restaurantId, phone, phoneNumberId, log, inboxOn } = ctx

  const gatedFeature = ROUTE_FEATURE[resolved.route]
  if (gatedFeature) {
    const config = await getReplyConfig(restaurantId)
    // Gate only on an explicit disable; a missing/degraded config leaves the
    // function enabled (fail toward today's behavior).
    if (config?.features?.[gatedFeature] === false) {
      return handleUnknown(phoneNumberId, phone, restaurantId)
    }
  }

  switch (resolved.route) {
    case 'JOIN':
      return handleJoin({ message, restaurantId, phone, phoneNumberId, log })
    case 'POINTS':
      return handlePoints(phoneNumberId, phone, restaurantId)
    case 'HELP':
      return handleHelp(phoneNumberId, phone, restaurantId)
    case 'CONTACT':
      // INBOX-001 O4 only when the inbox is on (W2d); off → today's contact-us chain.
      if (!inboxOn) return handleContact(phoneNumberId, phone, restaurantId)
      return handleContactUs({ phoneNumberId, phone, restaurantId, log })
    case 'MY_CARD':
      return handleMyCard(phoneNumberId, phone, restaurantId)
    case 'STOP':
      return handleUnsubscribe(phoneNumberId, phone, restaurantId)
    case 'KEEP_PROMOS':
      // WAQ-017: the 'No, thanks' tap on the opt-out question; no writes.
      return handleKeepPromotions(phoneNumberId, phone, restaurantId)
    case 'START':
      return handleResubscribe(phoneNumberId, phone, restaurantId, message.messageId)
    case 'REWARDS':
    case 'REDEEM':
      return handleRewards(phoneNumberId, phone, restaurantId)
    case 'REDEEM_CODE':
      return handleRedeem(phoneNumberId, phone, resolved.argument ?? '', restaurantId)
    case 'REWARD_REDEEM':
      return handleRewardRedeem(phoneNumberId, phone, extractRewardId(message.text), restaurantId)
    case 'CLAIM':
      return handleClaim({ phoneNumberId, phone, campaignId: resolved.argument ?? '', restaurantId, log })
    case 'receipt-image':
      return handleReceiptImage(phoneNumberId, phone, restaurantId, message.imageUrl, message.imageId)
    case 'BOOK':
      return dispatchBook(ctx)
    case 'YES':
    case 'NO':
      return dispatchConfirmation(ctx, resolved.route)
    default:
      return dispatchConfirmation(ctx, null)
  }
}

async function dispatchConfirmation(
  ctx: DispatchContext,
  route: 'YES' | 'NO' | null
) {
  const { message, restaurantId, phone, phoneNumberId } = ctx
  // Q-G: receipt confirmation wins YES.
  const receiptHandled = await handleReceiptConfirmation({
    phoneNumberId,
    phone,
    route,
    restaurantId,
    text: route === null ? (message.text ?? '') : undefined,
  })
  if (receiptHandled) return

  // WONB-007: opt-in YES/NO only when receipt didn't claim the route.
  const optinCtx = { phoneNumberId, phone, restaurantId }
  if (route === 'YES' && (await handleOptinConfirmation(optinCtx))) return
  if (route === 'NO' && (await handleOptinRejection(optinCtx))) return

  // BOOK-001 (AC-4, AC-8) / WAQ-017: only genuinely unmatched text reaches the
  // classifier (opt-out check, booking router, then the reply agent) — never a
  // YES/NO that receipt/opt-in did not claim, and never a gated route that fell back.
  if (route === null) return dispatchUnmatchedText(ctx)

  return handleUnknown(phoneNumberId, phone, restaurantId)
}

// BOOK-001 (AC-5): mode off keeps today's path for the literal text (receipt
// check, then the unknown reply). A booking link that cannot be built gives
// the unknown reply directly: BOOK is a matched route, so no classifier.
async function dispatchBook(ctx: DispatchContext) {
  const outcome = await handleBookCommand(ctx)
  if (outcome === 'off') return dispatchConfirmation(ctx, null)
  if (outcome === 'unavailable') return handleUnknown(ctx.phoneNumberId, ctx.phone, ctx.restaurantId)
}

function extractRewardId(rawText: string | undefined): string {
  return (rawText ?? '').trim().toUpperCase().replace('REWARD_', '').toLowerCase()
}
