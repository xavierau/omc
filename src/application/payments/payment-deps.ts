/**
 * BOOK-014: composition root for the deposit use cases (as booking-deps.ts is
 * for bookings). Routes take their dependencies from here; tests pass fakes
 * and the test adapter instead. The registry decides the provider per
 * deposit / account (spec AC-15); no Stripe import here (R51).
 */
import { randomUUID } from 'node:crypto'
import { productionPaymentRegistry } from '@/infrastructure/payments/registry'
import { paymentLog } from '@/infrastructure/payments/payment-logger'
import { bookingDepositStore, depositActivityReader, depositBookingWriter, handRefundDepositReader } from '@/infrastructure/supabase/repositories/booking-deposit-repository'
import { merchantPaymentAccountReader } from '@/infrastructure/supabase/repositories/merchant-payment-account-repository'
import { merchantPaymentAccountStore } from '@/infrastructure/supabase/repositories/merchant-payment-account-store'
import { releaseIdempotencyKey, tryMarkProcessed } from '@/infrastructure/supabase/idempotency'
import { appBaseUrl } from '@/infrastructure/config/app-url'
import { findStaffBooking } from '@/infrastructure/supabase/repositories/staff-booking-repository'
import { bookingSettingsReader } from '@/infrastructure/supabase/repositories/booking-config-repository'
import { bookingTokenStore } from '@/infrastructure/supabase/repositories/booking-token-repository'
import { paymentLinkDetailsReader } from '@/infrastructure/supabase/repositories/payment-link-details-repository'
import { mintPaymentLinkToken } from '@/domain/services/payment-link-token'
import type { PaymentProviderCode } from '@/domain/ports/payment-gateway'
import type { HandRefundDepositReader, WebhookClaimStore } from '@/domain/ports/booking-deposit'
import type { StartDepositDeps } from './start-deposit'
import type { ProcessPaymentWebhookDeps } from './process-payment-webhook'
import type { DepositPaid } from './handle-payment-event'
import type { ExpireDepositsDeps } from './expire-deposits'
import type { RedriveRefundsDeps } from './redrive-stalled-refunds'
import type { DepositDecisionDeps, StaffDepositLinkDeps } from './deposit-decisions'
import type { ResolvePaymentLinkDeps } from './resolve-payment-link'
import type { PaymentAccountDeps } from './payment-account'
import type { LinkPaymentAccountDeps } from './link-payment-account'
import { paymentLinkAudit, paymentLinkStateStore } from '@/infrastructure/supabase/repositories/payment-link-repository'
import { mintLinkState } from '@/domain/services/payment-link-state'
import type { BookingPageDepositDeps } from './booking-page-deposit'
import { recordDecisionMessage } from '@/infrastructure/supabase/repositories/booking-request-repository'
import { depositPaidHook } from './deposit-paid-hook'
import { agentHoldLapsedNotice } from './notify-agent-hold-lapsed'
import { lapsedHoldBookingReader } from '@/infrastructure/supabase/repositories/lapsed-hold-booking-repository'
import { findMemberByPhone } from '@/infrastructure/supabase/repositories/member-repository'
import { getRestaurantPhoneNumberId } from '@/infrastructure/supabase/repositories/restaurant-repository'
import { getAgentConfig } from '@/infrastructure/supabase/repositories/agent-config-repository'
import { sendTextMessage } from '@/infrastructure/whatsapp/messaging'
import { languageOf } from '@/application/booking/send-booking-message'
import { depositsEnabledAnywhere, depositsEnabledFor } from '@/infrastructure/config/deposits-switch'
import { depositGatedAccounts, depositSurfaceOpen } from './deposits-release'

const now = () => new Date()

const webhookClaims: WebhookClaimStore = {
  claim: (key) => tryMarkProcessed(key, (level, event, data) => paymentLog(level === 'critical' ? 'error' : level, event, data as Record<string, unknown>)),
  release: releaseIdempotencyKey,
}

/**
 * BOOK-021: the account every channel's "deposit or not" decision reads, behind the
 * DEPOSITS_ENABLED switch (a restaurant left off reads as having no account).
 */
const channelAccounts = depositGatedAccounts(merchantPaymentAccountReader, depositsEnabledFor)

/** For the channels (W3 /b, W5 agents, W4 staff create): the account and the atomic booking + deposit writer. */
export const depositChannelPorts = { accounts: channelAccounts, writer: depositBookingWriter }

/** BOOK-021 (R78): /p and the provider webhook answer only while the switch is on somewhere or a deposit is not final. */
export function paymentsSurfaceOpen(): Promise<boolean> {
  return depositSurfaceOpen({ enabledAnywhere: depositsEnabledAnywhere, activity: depositActivityReader, log: paymentLog })
}

export function startDepositDeps(): StartDepositDeps {
  return {
    registry: productionPaymentRegistry(),
    deposits: bookingDepositStore,
    appBaseUrl: appBaseUrl(),
    newId: randomUUID,
    mintToken: mintPaymentLinkToken,
    now,
    log: paymentLog,
  }
}

/**
 * The paid-event hook of every booking source (W6a, W5 merge note D1): the
 * booking page's (chat, campaign: "received", W3), the agents' (AI agent and
 * personal agents: "received", W5) and staff's ("confirmed", W5). Each source
 * gets exactly one diner message. booking-deps imports this module, so its
 * sender is loaded at call time.
 */
async function depositPaid(paid: DepositPaid): Promise<void> {
  const { bookingMessageSender } = await import('@/application/booking/booking-deps')
  await depositPaidHook({ settings: bookingSettingsReader, sender: bookingMessageSender(), recordMessage: recordDecisionMessage })(paid)
}

/**
 * W6a (spec UI table, AI agent "Lapsed"): the AI agent's "hold lapsed" text,
 * in the diner's language with the tenant's AI disclosure, through the AI
 * agent's own free-form sender (agent-deps notifyText). Both lapse paths
 * (cron expiry, provider "session expired") call it.
 */
const agentHoldLapsed = agentHoldLapsedNotice({
  bookings: lapsedHoldBookingReader,
  language: async (restaurantId, phone) => languageOf(await findMemberByPhone(restaurantId, phone)),
  disclosure: async (restaurantId) => (await getAgentConfig(restaurantId)).disclosureText,
  sendText: async (restaurantId, phone, text) => {
    const phoneNumberId = await getRestaurantPhoneNumberId(restaurantId)
    if (!phoneNumberId) return false
    return (await sendTextMessage(phoneNumberId, phone, text)).ok
  },
  log: paymentLog,
})

/**
 * The payment webhook of one provider. Throws when the provider is not
 * configured (the route answers 500, R47). `onDepositPaid` is the channel hook;
 * the default sends each booking source's message (depositPaidHook).
 */
export function paymentWebhookDeps(
  code: PaymentProviderCode,
  onDepositPaid: (paid: DepositPaid) => Promise<void> = depositPaid
): ProcessPaymentWebhookDeps {
  const registry = productionPaymentRegistry()
  return {
    gateway: registry.get(code),
    claims: webhookClaims,
    deposits: bookingDepositStore,
    registry,
    accounts: merchantPaymentAccountStore,
    now,
    log: paymentLog,
    onDepositPaid,
    onLapsed: agentHoldLapsed,
  }
}

/** The expiry step of /api/cron/booking-reminders; W6a: with the AI agent's lapse text. */
export function expireDepositsDeps(): ExpireDepositsDeps {
  return { deposits: bookingDepositStore, registry: productionPaymentRegistry(), log: paymentLog, onLapsed: agentHoldLapsed }
}

/** The stalled-refund step of /api/cron/booking-reminders (review finding 1b). */
export function redriveRefundsDeps(): RedriveRefundsDeps {
  return { deposits: bookingDepositStore, registry: productionPaymentRegistry(), log: paymentLog }
}

/** Refund / Retry / Keep (W4's /deposit routes and the decline refund). */
export function depositDecisionDeps(): DepositDecisionDeps {
  return { deposits: bookingDepositStore, registry: productionPaymentRegistry(), log: paymentLog, now }
}

/** BOOK-018: the "Deposits to refund by hand" list. */
export function handRefundDeps(): { deposits: HandRefundDepositReader } {
  return { deposits: handRefundDepositReader }
}

/** W4: Copy link on a staff booking awaiting its deposit. */
export function staffDepositLinkDeps(): StaffDepositLinkDeps {
  return { deposits: bookingDepositStore, registry: productionPaymentRegistry(), findBooking: findStaffBooking }
}

/** GET /p/<token>; W3: with the booking slot and restaurant name on the live-link pages. */
export function paymentLinkDeps(): ResolvePaymentLinkDeps {
  return {
    deposits: bookingDepositStore,
    registry: productionPaymentRegistry(),
    now,
    log: paymentLog,
    details: paymentLinkDetailsReader,
    restaurants: bookingSettingsReader,
  }
}

/** W3: the deposit line on the /b page. */
export function bookingPageDepositDeps(): BookingPageDepositDeps {
  return { tokens: bookingTokenStore, settings: bookingSettingsReader, accounts: channelAccounts, now }
}

/** W2: Settings → Booking → Payments (connect, status). New accounts open with Stripe. */
export function paymentAccountDeps(): PaymentAccountDeps {
  return {
    registry: productionPaymentRegistry(),
    accounts: merchantPaymentAccountStore,
    onboardingProvider: 'stripe',
    appBaseUrl: appBaseUrl(),
    now,
    log: paymentLog,
  }
}

/** BOOK-016: Settings → Booking → Payments → "Link my existing Stripe account" (start and the provider's return). */
export function linkPaymentAccountDeps(): LinkPaymentAccountDeps {
  return { ...paymentAccountDeps(), states: paymentLinkStateStore, audit: paymentLinkAudit, newState: mintLinkState }
}
