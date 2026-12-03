/**
 * BOOK-014 (spec S8, AC-15; threat R51): the ONLY contract booking code has
 * with a payment provider. Adapters live in `src/infrastructure/payments/<code>/`;
 * no provider type, id format or SDK import crosses this file. A new region
 * adds an adapter (plus its webhook route and onboarding screen), nothing else.
 *
 * Adapters never throw raw provider errors: a failed call is a
 * PaymentGatewayError with a fixed code; its message is for the server log
 * only and never reaches a diner or an agent (R64).
 */
import type { Money } from '@/domain/value-objects/money'

/** Registry key, stored on `merchant_payment_accounts.provider_code` and `booking_deposits.provider_code`. */
export type PaymentProviderCode = 'stripe' | 'test'

export interface HostedPaymentRequest {
  /** The restaurant's account at the provider (stored on the deposit at creation). */
  accountRef: string
  amount: Money
  /** One line the diner sees on the hosted page; no PII (R61). */
  description: string
  successUrl: string
  cancelUrl: string
  /** The hold's end. A provider may extend it to its own minimum; a payment after the hold is a late payment. */
  expiresAt: Date
  /** The deposit id: a retry never makes a second session. */
  idempotencyKey: string
  /** Exactly these two ids (R61). Never used to find a deposit (R49). */
  metadata: { deposit_id: string; booking_id: string }
}

export interface HostedPayment {
  sessionRef: string
  url: string
  expiresAt: Date
}

export interface RefundRequest {
  accountRef: string
  paymentRef: string
  amount: Money
  /** refund:<deposit id>:<attempt> (R56). */
  idempotencyKey: string
}

/**
 * W6e I-2: the status here is what the call answered, and an idempotent replay answers what the provider
 * said FIRST (Stripe), so booking code never settles on it: it records `refundRef` and reads the status
 * with getRefundStatus.
 */
export type RefundResult =
  | { refundRef: string; status: 'succeeded' | 'pending' | 'failed' }
  /**
   * The provider says the payment is already fully refunded (review finding 1c): the money is back,
   * e.g. a re-drive after the original idempotency key expired (Stripe: 24 h). No new refund was made.
   */
  | { refundRef: null; status: 'already_refunded' }

/** W6d: a refund's status at the provider right now (provider-specific states folded to three). */
export type ProviderRefundStatus = 'succeeded' | 'pending' | 'failed'

/**
 * BOOK-017 (R70): why the provider failed a refund, folded to two codes; never the provider's text.
 * 'card_unavailable' = the guest's card is closed (expired, cancelled, lost or stolen): the provider
 * will not refund it again, so staff refund the guest another way. Anything else is 'other'.
 */
export type ProviderRefundFailure = 'card_unavailable' | 'other'

/** BOOK-017: a refund as the provider holds it now; `failure` is null unless the status is failed. */
export interface ProviderRefundState {
  status: ProviderRefundStatus
  failure: ProviderRefundFailure | null
}

/** W6d r2: one refund on a payment as the provider holds it now. */
export interface ProviderRefund {
  refundRef: string
  status: ProviderRefundStatus
  /** W6e I-3: how much this refund returns (minor units), so a partial refund made outside the app is never taken for the deposit's. */
  amount: Money
  /** BOOK-017: null unless the status is failed. */
  failure: ProviderRefundFailure | null
}

export interface ProviderAccountStatus {
  chargesEnabled: boolean
  detailsSubmitted: boolean
  currency: string | null
  disabledReason: string | null
}

interface EventBase {
  /** The provider's event id: the idempotency key is `<provider code>:<eventId>` (R48). */
  eventId: string
  livemode: boolean
  /** The connected account the event came from (R49: must equal the deposit's). */
  accountRef: string | null
  /** W6-fix F6: when the provider created the event (ISO 8601); events can arrive out of order. */
  occurredAt: string
}

/** R51: every provider event an adapter understands, normalised. Unknown types never become one. */
export type NormalizedPaymentEvent =
  | (EventBase & {
      type: 'payment_succeeded'
      sessionRef: string
      paymentRef: string | null
      amount: Money | null
      /** The provider says the money is captured (Stripe: payment_status 'paid'). */
      paid: boolean
    })
  | (EventBase & { type: 'payment_expired'; sessionRef: string })
  /** One refund we can match by its id (W6-fix F1: only a recorded refund id settles a refund). */
  | (EventBase & { type: 'refund_succeeded'; paymentRef: string; refundRef: string })
  | (EventBase & { type: 'refund_failed'; paymentRef: string; refundRef: string })
  /**
   * W6-fix F1/F7: the payment was refunded, naming no refund (Stripe charge.refunded, which fires when a
   * refund is created, pending or not). `fullyRefunded` = the provider marks the whole amount refunded.
   * It settles none of OUR refunds; it only records a refund made outside the app (F7).
   */
  | (EventBase & { type: 'payment_refunded'; paymentRef: string; fullyRefunded: boolean })
  | (EventBase & { type: 'account_updated'; status: ProviderAccountStatus })
  | (EventBase & { type: 'account_deauthorized' })

export type NormalizedPaymentEventType = NormalizedPaymentEvent['type']

export interface WebhookRequest {
  rawBody: string
  headers: { get(name: string): string | null }
}

export type PaymentGatewayErrorCode =
  /** Network, provider outage, rate limit: try again later. */
  | 'unavailable'
  /** The provider refused the request (invalid, account restricted, permission). */
  | 'rejected'
  /** The object no longer exists at the provider. */
  | 'not_found'

export class PaymentGatewayError extends Error {
  constructor(readonly code: PaymentGatewayErrorCode, message: string) {
    super(message)
    this.name = 'PaymentGatewayError'
  }
}

/** The webhook signature is missing, malformed, stale or wrong (R47, R48). */
export class WebhookSignatureError extends Error {
  constructor(message = 'invalid webhook signature') {
    super(message)
    this.name = 'WebhookSignatureError'
  }
}

export interface PaymentGatewayPort {
  readonly code: PaymentProviderCode
  /** The mode this adapter was built for; an event in the other mode is ignored (R50). */
  readonly livemode: boolean
  /** Hosts a hosted-payment URL may point at; /p/<token> redirects only there (R62). */
  readonly allowedRedirectHosts: readonly string[]

  createAccount(input: { restaurantId: string }): Promise<{ accountRef: string }>
  createOnboardingLink(input: { accountRef: string; returnUrl: string; refreshUrl: string }): Promise<{ url: string }>
  getAccountStatus(accountRef: string): Promise<ProviderAccountStatus>

  /**
   * BOOK-016 (threat R71, R74): link an account the restaurant already has at the provider. The URL
   * sends the admin to the provider's sign-in and approve page; the provider sends them back to
   * `redirectUrl` with `state` and a one-time code. Throws PaymentGatewayError('unavailable') when the
   * provider is not set up for linking.
   */
  linkAuthorizationUrl(input: { state: string; redirectUrl: string }): Promise<{ url: string }>
  /**
   * Trades the one-time code for the linked account's id. Nothing else of the provider's answer leaves
   * the adapter (no tokens, R74). A code is used at most once: a second use may revoke the link (Stripe).
   */
  completeLink(input: { code: string }): Promise<{ accountRef: string }>
  /** Disconnects a just-linked account we refused (R75) so the platform keeps no access to it. */
  revokeLink(input: { accountRef: string }): Promise<void>

  createHostedPayment(request: HostedPaymentRequest): Promise<HostedPayment>
  /** Closes an open session. `expired: false` = it was already completed or closed (not an error, R57). */
  expireHostedPayment(input: { accountRef: string; sessionRef: string }): Promise<{ expired: boolean }>
  refund(request: RefundRequest): Promise<RefundResult>
  /**
   * W6-fix F7: true only when the provider says the payment is fully refunded AND every refund on it
   * has succeeded (none pending, failed or canceled). Throws PaymentGatewayError when it cannot tell.
   */
  confirmFullyRefunded(input: { accountRef: string; paymentRef: string }): Promise<boolean>
  /**
   * W6d: the refund's CURRENT status at the provider. Refund webhooks are snapshots delivered in no
   * guaranteed order, so a refund event settles on this, never on its payload. A failed or canceled
   * refund is 'failed' (terminal); anything not final yet is 'pending'. BOOK-017: a failed refund also
   * says why (`failure`). Throws PaymentGatewayError when it cannot tell.
   */
  getRefundStatus(input: { accountRef: string; refundRef: string }): Promise<ProviderRefundState>
  /**
   * W6d r2: every refund on the payment now, whoever made it. Asked before any new refund is
   * created, so a refund that is pending or succeeded is never requested twice. Throws
   * PaymentGatewayError when it cannot tell (then nothing is created).
   */
  listRefunds(input: { accountRef: string; paymentRef: string }): Promise<ProviderRefund[]>

  /** Verifies the signature on the raw body first (throws WebhookSignatureError), then normalises. */
  parseWebhook(request: WebhookRequest): NormalizedPaymentEvent[]
}

/** R51 / AC-15: the provider is chosen per restaurant by its account's provider code. */
export interface PaymentGatewayRegistry {
  get(code: PaymentProviderCode): PaymentGatewayPort
}

export function isPaymentProviderCode(value: unknown): value is PaymentProviderCode {
  return value === 'stripe' || value === 'test'
}
