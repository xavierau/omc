/**
 * BOOK-014: the Stripe adapter of PaymentGatewayPort. Stripe Connect
 * STANDARD, DIRECT charges on the restaurant's connected account (every call
 * carries `Stripe-Account` with the platform key), hosted Checkout in payment
 * mode, no application fee (owner 2026-11-27, spec decision 1). No card data
 * ever reaches us (PCI SAQ-A).
 *
 * Nothing Stripe-shaped leaves this folder (AC-15, R51): calls return port
 * types, failures become PaymentGatewayError with a fixed code and a message
 * of Stripe's error type/code only (R64), never the SDK error object.
 */
import Stripe from 'stripe'
import {
  PaymentGatewayError,
  WebhookSignatureError,
  type HostedPayment,
  type HostedPaymentRequest,
  type NormalizedPaymentEvent,
  type PaymentGatewayErrorCode,
  type PaymentGatewayPort,
  type ProviderAccountStatus,
  type ProviderRefund,
  type ProviderRefundFailure,
  type ProviderRefundState,
  type ProviderRefundStatus,
  type RefundRequest,
  type RefundResult,
  type WebhookRequest,
} from '@/domain/ports/payment-gateway'
import { money } from '@/domain/value-objects/money'
import { parseConnectClientId, parseStripeSettings, type StripeSettings } from './stripe-config'
import { normalizeStripeEvent, stripeAccountStatus } from './stripe-events'

/** Hosted Checkout lives on this host only (R62). */
export const STRIPE_CHECKOUT_HOSTS = ['checkout.stripe.com'] as const

/** Stripe Checkout: expires_at must be 30 minutes to 24 hours after creation; a margin either side. */
const SESSION_MIN_MS = 30 * 60_000 + 60_000
const SESSION_MAX_MS = 24 * 60 * 60_000 - 60_000

export interface StripeGatewayOptions extends StripeSettings {
  /** BOOK-016: the Connect OAuth client id; null/absent = linking an existing account is unavailable. */
  connectClientId?: string | null
  /** Tests pass a stubbed HTTP client; production uses the SDK's Node client. */
  httpClient?: Stripe.HttpClient
  now?: () => Date
}

function codeFor(err: unknown): PaymentGatewayErrorCode {
  if (err instanceof Stripe.errors.StripeConnectionError || err instanceof Stripe.errors.StripeAPIError || err instanceof Stripe.errors.StripeRateLimitError) {
    return 'unavailable'
  }
  // W6e N-1: an idempotency conflict says nothing about the refund the key made (an overlapping call may
  // still create it), so the attempt stays unknown, never failed.
  if (err instanceof Stripe.errors.StripeIdempotencyError) return 'unavailable'
  if (err instanceof Stripe.errors.StripeError && (err.statusCode === 404 || err.code === 'resource_missing')) return 'not_found'
  if (err instanceof Stripe.errors.StripeError) return 'rejected'
  return 'unavailable'
}

/**
 * R64: only Stripe's error type and code travel, never its free text (it can name accounts). W6d r2:
 * Stripe sends some refusals with no code (a re-refund after a failed card refund: invalid_request_error,
 * code null), so the HTTP status stands in for it then (`http_400`).
 */
function gatewayError(op: string, err: unknown): PaymentGatewayError {
  const type = err instanceof Stripe.errors.StripeError ? err.type : (err as Error)?.name ?? 'Error'
  const code = err instanceof Stripe.errors.StripeError ? (err.code ?? (err.statusCode ? `http_${err.statusCode}` : '')) : ''
  return new PaymentGatewayError(codeFor(err), `stripe ${op} ${type}${code ? ` ${code}` : ''}`)
}

async function call<T>(op: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    throw gatewayError(op, err)
  }
}

/** Unix seconds, rounded UP so the session never closes before the hold it serves (review finding 5). */
export function sessionExpiry(requested: Date, now: Date): number {
  const ms = Math.min(Math.max(requested.getTime(), now.getTime() + SESSION_MIN_MS), now.getTime() + SESSION_MAX_MS)
  return Math.ceil(ms / 1000)
}

/** failed and canceled are terminal failures; pending and requires_action are not final yet. */
function refundStatus(refund: Stripe.Refund): ProviderRefundStatus {
  if (refund.status === 'succeeded') return 'succeeded'
  return refund.status === 'failed' || refund.status === 'canceled' ? 'failed' : 'pending'
}

/**
 * BOOK-017 (R70): Stripe's failure_reason folded to two codes. A closed card (expired, cancelled,
 * lost or stolen) can't be refunded again (docs.stripe.com/refunds#failed-refunds); any other or
 * missing reason, and a canceled refund, is 'other'. Null unless the refund failed.
 */
const CARD_UNAVAILABLE: ReadonlySet<string> = new Set(['expired_or_canceled_card', 'lost_or_stolen_card'])

function refundState(refund: Stripe.Refund): ProviderRefundState {
  const status = refundStatus(refund)
  const failure: ProviderRefundFailure | null =
    status !== 'failed' ? null : refund.failure_reason && CARD_UNAVAILABLE.has(refund.failure_reason) ? 'card_unavailable' : 'other'
  return { status, failure }
}

export function createStripeGateway(options: StripeGatewayOptions): PaymentGatewayPort {
  const settings = parseStripeSettings({
    STRIPE_SECRET_KEY: options.secretKey,
    STRIPE_WEBHOOK_SECRET: options.webhookSecret,
    STRIPE_MODE: options.mode,
  })
  const stripe = new Stripe(settings.secretKey, {
    maxNetworkRetries: 1,
    timeout: 10_000,
    telemetry: false,
    ...(options.httpClient ? { httpClient: options.httpClient } : {}),
  })
  const now = options.now ?? (() => new Date())
  const listPage = (accountRef: string, paymentRef: string) =>
    call('refunds.list', () => stripe.refunds.list({ payment_intent: paymentRef, limit: 100 }, { stripeAccount: accountRef }))

  return {
    code: 'stripe',
    livemode: settings.mode === 'live',
    allowedRedirectHosts: STRIPE_CHECKOUT_HOSTS,

    async createAccount({ restaurantId }) {
      const account = await call('accounts.create', () =>
        stripe.accounts.create({ type: 'standard', metadata: { restaurant_id: restaurantId } })
      )
      return { accountRef: account.id }
    },

    async createOnboardingLink({ accountRef, returnUrl, refreshUrl }) {
      const link = await call('accountLinks.create', () =>
        stripe.accountLinks.create({ account: accountRef, return_url: returnUrl, refresh_url: refreshUrl, type: 'account_onboarding' })
      )
      return { url: link.url }
    },

    async getAccountStatus(accountRef): Promise<ProviderAccountStatus> {
      return stripeAccountStatus(await call('accounts.retrieve', () => stripe.accounts.retrieve(accountRef)))
    },

    /**
     * BOOK-016: Connect OAuth for Standard accounts (docs.stripe.com/connect/oauth-standard-accounts,
     * docs.stripe.com/connect/oauth-reference): scope read_write, our state, the registered redirect URI.
     * No stripe_user[...] prefill: nothing about the restaurant is sent.
     */
    async linkAuthorizationUrl({ state, redirectUrl }) {
      const clientId = options.connectClientId ?? null
      if (!clientId) throw new PaymentGatewayError('unavailable', 'stripe connect client id not set')
      const url = stripe.oauth.authorizeUrl({ response_type: 'code', client_id: clientId, scope: 'read_write', state, redirect_uri: redirectUrl })
      return { url }
    },

    /**
     * POST connect.stripe.com/oauth/token with the platform key. Only stripe_user_id is read; the access
     * and refresh tokens in the answer are dropped here and never stored or logged (R74): direct charges
     * use the platform key with the Stripe-Account header.
     */
    async completeLink({ code }) {
      const token = await call('oauth.token', () => stripe.oauth.token({ grant_type: 'authorization_code', code }))
      const accountRef = token.stripe_user_id
      if (typeof accountRef !== 'string' || !accountRef.startsWith('acct_')) throw new PaymentGatewayError('rejected', 'stripe oauth.token no account')
      return { accountRef }
    },

    async revokeLink({ accountRef }) {
      const clientId = options.connectClientId ?? null
      if (!clientId) throw new PaymentGatewayError('unavailable', 'stripe connect client id not set')
      await call('oauth.deauthorize', () => stripe.oauth.deauthorize({ client_id: clientId, stripe_user_id: accountRef }))
    },

    async createHostedPayment(request: HostedPaymentRequest): Promise<HostedPayment> {
      const session = await call('checkout.sessions.create', () =>
        stripe.checkout.sessions.create(
          {
            mode: 'payment',
            // Card only (wallets ride on it): settles synchronously, so a completed session is paid or not, never later.
            allowed_payment_method_types: ['card'],
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: request.amount.currency.toLowerCase(),
                  unit_amount: request.amount.amountMinor,
                  product_data: { name: request.description },
                },
              },
            ],
            success_url: request.successUrl,
            cancel_url: request.cancelUrl,
            expires_at: sessionExpiry(request.expiresAt, now()),
            // R61: exactly the two ids; no customer email, phone or name.
            metadata: { deposit_id: request.metadata.deposit_id, booking_id: request.metadata.booking_id },
          },
          { stripeAccount: request.accountRef, idempotencyKey: request.idempotencyKey }
        )
      )
      if (!session.url) throw new PaymentGatewayError('rejected', 'stripe checkout.sessions.create no url')
      return { sessionRef: session.id, url: session.url, expiresAt: new Date(session.expires_at * 1000) }
    },

    async expireHostedPayment({ accountRef, sessionRef }) {
      try {
        await stripe.checkout.sessions.expire(sessionRef, {}, { stripeAccount: accountRef })
        return { expired: true }
      } catch (err) {
        // Completed or already expired: not an error (R57); a late payment is the webhook's to refund.
        if (err instanceof Stripe.errors.StripeInvalidRequestError && err.statusCode !== 404) return { expired: false }
        throw gatewayError('checkout.sessions.expire', err)
      }
    },

    async refund(request: RefundRequest): Promise<RefundResult> {
      let refund: Stripe.Refund
      try {
        refund = await stripe.refunds.create(
          { payment_intent: request.paymentRef, amount: request.amount.amountMinor },
          { stripeAccount: request.accountRef, idempotencyKey: request.idempotencyKey }
        )
      } catch (err) {
        // Review finding 1c: the charge is fully refunded already (e.g. a re-drive after the 24 h key expired).
        if (err instanceof Stripe.errors.StripeInvalidRequestError && err.code === 'charge_already_refunded') {
          return { refundRef: null, status: 'already_refunded' }
        }
        throw gatewayError('refunds.create', err)
      }
      return { refundRef: refund.id, status: refundStatus(refund) }
    },

    /**
     * W6-fix F7: the charge says it is fully refunded and every refund on the payment succeeded. A
     * charge's refunds are not in its webhook payload (expandable only), so both are read here.
     */
    async confirmFullyRefunded({ accountRef, paymentRef }): Promise<boolean> {
      const intent = await call('paymentIntents.retrieve', () =>
        stripe.paymentIntents.retrieve(paymentRef, { expand: ['latest_charge'] }, { stripeAccount: accountRef })
      )
      const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null
      if (!charge?.refunded) return false
      const refunds = await listPage(accountRef, paymentRef)
      return refunds.data.length > 0 && !refunds.has_more && refunds.data.every((r) => r.status === 'succeeded')
    },

    /** W6d r2: one page of 100 covers any deposit; more than that is "cannot tell", so the caller creates nothing. */
    async listRefunds({ accountRef, paymentRef }): Promise<ProviderRefund[]> {
      const refunds = await listPage(accountRef, paymentRef)
      if (refunds.has_more) throw new PaymentGatewayError('rejected', 'stripe refunds.list more than one page')
      return refunds.data.map((r) => ({ refundRef: r.id, ...refundState(r), amount: money(r.amount, r.currency) }))
    },

    /** W6d: the refund as Stripe holds it now, on the connected account (events are unordered snapshots). */
    async getRefundStatus({ accountRef, refundRef }): Promise<ProviderRefundState> {
      return refundState(await call('refunds.retrieve', () => stripe.refunds.retrieve(refundRef, {}, { stripeAccount: accountRef })))
    },

    parseWebhook({ rawBody, headers }: WebhookRequest): NormalizedPaymentEvent[] {
      const signature = headers.get('stripe-signature')
      if (!signature) throw new WebhookSignatureError('missing stripe-signature')
      let event: Stripe.Event
      try {
        event = stripe.webhooks.constructEvent(rawBody, signature, settings.webhookSecret)
      } catch {
        throw new WebhookSignatureError()
      }
      return normalizeStripeEvent(event)
    },
  }
}

/**
 * The production adapter: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_MODE from the environment (throws if unusable);
 * BOOK-016: STRIPE_CONNECT_CLIENT_ID when set.
 */
export function stripeGatewayFromEnv(env: Record<string, string | undefined> = process.env): PaymentGatewayPort {
  return createStripeGateway({ ...parseStripeSettings(env), connectClientId: parseConnectClientId(env) })
}
