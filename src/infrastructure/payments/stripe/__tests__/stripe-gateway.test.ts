// BOOK-014 W1 AC-4: the Stripe adapter with the real SDK and a stubbed HTTP
// client: no network, no real key. Asserts what Stripe would receive (direct
// charge on the connected account, R61 metadata), the webhook mapping (R51),
// the key/mode checks (R50, R63) and that provider error text never leaves
// the adapter (R64).
import { describe, it, expect } from 'vitest'
import Stripe from 'stripe'
import { createStripeGateway, sessionExpiry, stripeGatewayFromEnv } from '../stripe-gateway'
import { StripeConfigError, parseStripeSettings } from '../stripe-config'
import { PaymentGatewayError, WebhookSignatureError } from '@/domain/ports/payment-gateway'
import { money } from '@/domain/value-objects/money'
import { STAFF_HOLD_MS } from '@/domain/entities/booking-deposit'
import { processPaymentWebhook } from '@/application/payments/process-payment-webhook'
import { FakeDepositLedger, FakeWebhookClaims, memoryLog } from '@/test-utils/fake-booking-deposit'
import { MemoryMerchantAccountStore } from '@/infrastructure/payments/test/memory-account-store'
import { createPaymentGatewayRegistry } from '@/infrastructure/payments/registry'

const KEY = 'sk_test_51FAKEkeyForUnitTestsOnly000000'
const WHSEC = 'whsec_unit_test_secret_000000000000'
const NOW = new Date('2026-12-01T10:00:00Z')

interface Sent {
  method: string
  path: string
  headers: Headers
  body: URLSearchParams
}

type Reply = { status: number; json: unknown }

function stubbedStripe(reply: (req: Sent) => Reply | Promise<Reply>) {
  const sent: Sent[] = []
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const req: Sent = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      headers: new Headers(init?.headers as HeadersInit),
      body: new URLSearchParams(typeof init?.body === 'string' ? init.body : ''),
    }
    sent.push(req)
    const r = await reply(req)
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
  }) as typeof fetch
  const gateway = createStripeGateway({ secretKey: KEY, webhookSecret: WHSEC, mode: 'test', httpClient: Stripe.createFetchHttpClient(fetchFn), now: () => NOW })
  return { gateway, sent }
}

const session = { id: 'cs_test_1', object: 'checkout.session', url: 'https://checkout.stripe.com/c/pay/cs_test_1', expires_at: 1_764_585_000 }
const stripeError = (status: number, type: string, message: string, code?: string): Reply => ({ status, json: { error: { type, message, ...(code ? { code } : {}) } } })

const hosted = {
  accountRef: 'acct_1RESTAURANT',
  amount: money(40000, 'HKD'),
  description: 'Deposit · Café A · 2026-12-24 19:00 · 4 guests',
  successUrl: 'https://app.example/p/tok?return=success',
  cancelUrl: 'https://app.example/p/tok?return=cancel',
  expiresAt: new Date(NOW.getTime() + 30 * 60_000),
  idempotencyKey: 'dep-uuid-1',
  metadata: { deposit_id: 'dep-uuid-1', booking_id: 'book-uuid-1' },
}

describe('createHostedPayment: Checkout Session on the connected account (direct charge)', () => {
  it('carries Stripe-Account, amount, currency, expires_at, the idempotency key and metadata ONLY {deposit_id, booking_id} (R61)', async () => {
    const { gateway, sent } = stubbedStripe(() => ({ status: 200, json: session }))
    const out = await gateway.createHostedPayment(hosted)
    expect(out).toEqual({ sessionRef: 'cs_test_1', url: session.url, expiresAt: new Date(session.expires_at * 1000) })
    const [req] = sent
    expect(req.method).toBe('POST')
    expect(req.path).toBe('/v1/checkout/sessions')
    expect(req.headers.get('stripe-account')).toBe('acct_1RESTAURANT')
    expect(req.headers.get('idempotency-key')).toBe('dep-uuid-1')
    expect(req.headers.get('authorization')).toBe(`Bearer ${KEY}`)
    const body = Object.fromEntries(req.body)
    expect(body).toMatchObject({
      mode: 'payment',
      'allowed_payment_method_types[0]': 'card',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'hkd',
      'line_items[0][price_data][unit_amount]': '40000',
      'line_items[0][price_data][product_data][name]': hosted.description,
      success_url: hosted.successUrl,
      cancel_url: hosted.cancelUrl,
      expires_at: String(Math.floor(NOW.getTime() / 1000) + 31 * 60),
    })
    expect(Object.keys(body).filter((k) => k.startsWith('metadata')).sort()).toEqual(['metadata[booking_id]', 'metadata[deposit_id]'])
    expect(body['metadata[deposit_id]']).toBe('dep-uuid-1')
    expect(body['metadata[booking_id]']).toBe('book-uuid-1')
    for (const k of Object.keys(body)) expect(k).not.toMatch(/customer|email|phone|application_fee|payment_intent_data|client_reference_id/)
  })

  it('expires_at stays inside Stripe’s 30 min .. 24 h window', () => {
    const s = (ms: number) => sessionExpiry(new Date(NOW.getTime() + ms), NOW) - NOW.getTime() / 1000
    expect(s(30 * 60_000)).toBe(31 * 60)
    expect(s(24 * 3_600_000)).toBe(24 * 3600 - 60)
    expect(s(2 * 3_600_000)).toBe(2 * 3600)
  })

  it('review finding 5: a staff hold never outlives its Checkout Session (hold <= Stripe maximum, rounded up to the second)', () => {
    expect(STAFF_HOLD_MS).toBeLessThanOrEqual(24 * 3_600_000 - 2 * 60_000)
    const t0 = Date.parse('2026-12-01T10:00:00.789Z')
    const hold = new Date(t0 + STAFF_HOLD_MS)
    for (const lag of [0, 250, 5_000, 59_000]) {
      expect(sessionExpiry(hold, new Date(t0 + lag)) * 1000, `lag ${lag}`).toBeGreaterThanOrEqual(hold.getTime())
    }
  })

  it('R64: a Stripe error becomes a coded PaymentGatewayError without Stripe’s text (it can name accounts)', async () => {
    const { gateway } = stubbedStripe(() => stripeError(400, 'invalid_request_error', 'No such account: acct_1LEAKED', 'account_invalid'))
    const err = await gateway.createHostedPayment(hosted).catch((e) => e)
    expect(err).toBeInstanceOf(PaymentGatewayError)
    expect(err.code).toBe('rejected')
    expect(err.message).toBe('stripe checkout.sessions.create StripeInvalidRequestError account_invalid')
    expect(err.message).not.toContain('acct_1LEAKED')
  })

  it('404 resource_missing -> not_found; a connection failure -> unavailable', async () => {
    const missing = stubbedStripe(() => stripeError(404, 'invalid_request_error', 'No such refund', 'resource_missing'))
    expect((await missing.gateway.getAccountStatus('acct_x').catch((e) => e)).code).toBe('not_found')
    const down = stubbedStripe(() => {
      throw new TypeError('fetch failed')
    })
    expect((await down.gateway.getAccountStatus('acct_x').catch((e) => e)).code).toBe('unavailable')
  })
})

describe('expire, refund, accounts', () => {
  it('expire: open -> expired:true; already completed (400) -> expired:false, not an error (R57)', async () => {
    const ok = stubbedStripe(() => ({ status: 200, json: { ...session, status: 'expired' } }))
    expect(await ok.gateway.expireHostedPayment({ accountRef: 'acct_1R', sessionRef: 'cs_test_1' })).toEqual({ expired: true })
    expect(ok.sent[0].path).toBe('/v1/checkout/sessions/cs_test_1/expire')
    expect(ok.sent[0].headers.get('stripe-account')).toBe('acct_1R')
    const done = stubbedStripe(() => stripeError(400, 'invalid_request_error', 'Only Checkout Sessions with a status in ["open"] can be expired.'))
    expect(await done.gateway.expireHostedPayment({ accountRef: 'acct_1R', sessionRef: 'cs_test_1' })).toEqual({ expired: false })
  })

  it('refund: full amount on the payment intent, on the connected account, with the given key', async () => {
    const { gateway, sent } = stubbedStripe(() => ({ status: 200, json: { id: 're_1', object: 'refund', status: 'pending' } }))
    expect(await gateway.refund({ accountRef: 'acct_1R', paymentRef: 'pi_1', amount: money(40000, 'HKD'), idempotencyKey: 'refund:d1:1' })).toEqual({
      refundRef: 're_1', status: 'pending',
    })
    expect(sent[0].path).toBe('/v1/refunds')
    expect(Object.fromEntries(sent[0].body)).toEqual({ payment_intent: 'pi_1', amount: '40000' })
    expect(sent[0].headers.get('stripe-account')).toBe('acct_1R')
    expect(sent[0].headers.get('idempotency-key')).toBe('refund:d1:1')
  })

  it('review finding 1c: charge_already_refunded -> already_refunded (money is back), not an error; other refusals stay errors', async () => {
    const done = stubbedStripe(() => stripeError(400, 'invalid_request_error', 'Charge ch_1 has already been refunded.', 'charge_already_refunded'))
    expect(await done.gateway.refund({ accountRef: 'acct_1R', paymentRef: 'pi_1', amount: money(40000, 'HKD'), idempotencyKey: 'refund:d1:2' })).toEqual({
      refundRef: null, status: 'already_refunded',
    })
    const tooMuch = stubbedStripe(() => stripeError(400, 'invalid_request_error', 'Refund amount is greater than unrefunded amount.', 'amount_too_large'))
    const err = await tooMuch.gateway.refund({ accountRef: 'acct_1R', paymentRef: 'pi_1', amount: money(40000, 'HKD'), idempotencyKey: 'refund:d1:3' }).catch((e) => e)
    expect(err).toBeInstanceOf(PaymentGatewayError)
    expect(err.code).toBe('rejected')
  })

  it('Standard account created server side; onboarding link and status read from Stripe', async () => {
    const { gateway, sent } = stubbedStripe((req) => {
      if (req.path === '/v1/accounts') return { status: 200, json: { id: 'acct_1NEW', object: 'account' } }
      if (req.path === '/v1/account_links') return { status: 200, json: { object: 'account_link', url: 'https://connect.stripe.com/setup/s/x' } }
      return {
        status: 200,
        json: { id: 'acct_1NEW', object: 'account', charges_enabled: true, details_submitted: true, default_currency: 'hkd', requirements: { disabled_reason: null } },
      }
    })
    expect(await gateway.createAccount({ restaurantId: 'rest-a' })).toEqual({ accountRef: 'acct_1NEW' })
    expect(Object.fromEntries(sent[0].body)).toEqual({ type: 'standard', 'metadata[restaurant_id]': 'rest-a' })
    expect(sent[0].headers.get('stripe-account')).toBeNull()
    expect(await gateway.createOnboardingLink({ accountRef: 'acct_1NEW', returnUrl: 'https://a/r', refreshUrl: 'https://a/f' })).toEqual({
      url: 'https://connect.stripe.com/setup/s/x',
    })
    expect(Object.fromEntries(sent[1].body)).toMatchObject({ account: 'acct_1NEW', type: 'account_onboarding' })
    expect(await gateway.getAccountStatus('acct_1NEW')).toEqual({ chargesEnabled: true, detailsSubmitted: true, currency: 'HKD', disabledReason: null })
  })
})

describe('W6-fix F7 confirmFullyRefunded: the charge is fully refunded and every refund succeeded', () => {
  const intent = (charge: Record<string, unknown>) => ({ id: 'pi_1', object: 'payment_intent', latest_charge: { id: 'ch_1', object: 'charge', ...charge } })
  const list = (statuses: string[], hasMore = false) => ({
    object: 'list', has_more: hasMore, url: '/v1/refunds',
    data: statuses.map((status, i) => ({ id: `re_${i}`, object: 'refund', status, payment_intent: 'pi_1' })),
  })
  const stub = (charge: Record<string, unknown>, refunds: ReturnType<typeof list>) =>
    stubbedStripe((req) => (req.path.startsWith('/v1/payment_intents/') ? { status: 200, json: intent(charge) } : { status: 200, json: refunds }))

  it('reads the intent with latest_charge expanded and the refunds list on the connected account', async () => {
    const { gateway, sent } = stub({ refunded: true }, list(['succeeded']))
    expect(await gateway.confirmFullyRefunded({ accountRef: 'acct_1R', paymentRef: 'pi_1' })).toBe(true)
    expect(sent[0].method).toBe('GET')
    expect(sent[0].path).toBe('/v1/payment_intents/pi_1')
    expect(sent[0].headers.get('stripe-account')).toBe('acct_1R')
    expect(sent[1].path).toBe('/v1/refunds')
    expect(sent[1].headers.get('stripe-account')).toBe('acct_1R')
  })

  it.each([
    ['not fully refunded', { refunded: false }, list(['succeeded'])],
    ['a refund still pending', { refunded: true }, list(['succeeded', 'pending'])],
    ['a refund failed', { refunded: true }, list(['failed', 'succeeded'])],
    ['a refund canceled', { refunded: true }, list(['canceled'])],
    ['no refunds listed', { refunded: true }, list([])],
    ['more refunds than one page', { refunded: true }, list(['succeeded'], true)],
  ])('%s -> false', async (_label, charge, refunds) => {
    expect(await stub(charge, refunds).gateway.confirmFullyRefunded({ accountRef: 'acct_1R', paymentRef: 'pi_1' })).toBe(false)
  })

  it('a Stripe failure is a PaymentGatewayError with no Stripe text', async () => {
    const { gateway } = stubbedStripe(() => stripeError(500, 'api_error', 'Something about acct_1R went wrong'))
    const err = await gateway.confirmFullyRefunded({ accountRef: 'acct_1R', paymentRef: 'pi_1' }).catch((e) => e)
    expect(err).toBeInstanceOf(PaymentGatewayError)
    expect(err.message).not.toContain('acct_1R')
  })
})

describe('W6d getRefundStatus: the refund as Stripe holds it now, on the connected account', () => {
  const refund = (status: string) => ({ id: 're_1', object: 'refund', status, payment_intent: 'pi_1' })

  it('GET /v1/refunds/<id> with the Stripe-Account header', async () => {
    const { gateway, sent } = stubbedStripe(() => ({ status: 200, json: refund('succeeded') }))
    expect(await gateway.getRefundStatus({ accountRef: 'acct_1R', refundRef: 're_1' })).toEqual({ status: 'succeeded', failure: null }) // BOOK-017: the read now carries the failure reason
    expect(sent).toHaveLength(1)
    expect(sent[0].method).toBe('GET')
    expect(sent[0].path).toBe('/v1/refunds/re_1')
    expect(sent[0].headers.get('stripe-account')).toBe('acct_1R')
  })

  it.each([
    ['succeeded', 'succeeded'],
    ['pending', 'pending'],
    ['requires_action', 'pending'],
    ['failed', 'failed'],
    ['canceled', 'failed'],
  ])('Stripe %s -> %s', async (stripeStatus, expected) => {
    const { gateway } = stubbedStripe(() => ({ status: 200, json: refund(stripeStatus) }))
    expect(await gateway.getRefundStatus({ accountRef: 'acct_1R', refundRef: 're_1' })).toMatchObject({ status: expected }) // BOOK-017: reasons in the BOOK-017 block below
  })

  it.each([
    [500, 'api_error', undefined, 'unavailable'],
    [403, 'invalid_request_error', 'secret_key_required', 'rejected'],
    [404, 'invalid_request_error', 'resource_missing', 'not_found'],
  ])('HTTP %s %s %s -> PaymentGatewayError %s with no Stripe text', async (status, type, code, expected) => {
    const { gateway } = stubbedStripe(() => stripeError(status, type, 'No such refund re_1 on acct_1R', code))
    const err = await gateway.getRefundStatus({ accountRef: 'acct_1R', refundRef: 're_1' }).catch((e) => e)
    expect(err).toBeInstanceOf(PaymentGatewayError)
    expect(err.code).toBe(expected)
    expect(err.message).not.toContain('acct_1R')
    expect(err.message).not.toContain('No such refund')
  })
})

describe('W6d r2: a refusal with no Stripe code carries the HTTP status instead (no message text)', () => {
  it('refunds.create 400 invalid_request_error, code null -> rejected, "stripe refunds.create StripeInvalidRequestError http_400"', async () => {
    const { gateway } = stubbedStripe(() => stripeError(400, 'invalid_request_error', 'A previous attempt to refund charge ch_1 to card card_1 failed'))
    const err = await gateway
      .refund({ accountRef: 'acct_1R', paymentRef: 'pi_1', amount: money(20000, 'HKD'), idempotencyKey: 'refund:dep:2' })
      .catch((e) => e)
    expect(err).toBeInstanceOf(PaymentGatewayError)
    expect(err.code).toBe('rejected')
    expect(err.message).toBe('stripe refunds.create StripeInvalidRequestError http_400')
  })
})

describe('W6d r2 listRefunds: every refund on the payment, on the connected account', () => {
  const list = (rows: Array<[string, string]>, hasMore = false) => ({
    object: 'list', has_more: hasMore, url: '/v1/refunds',
    data: rows.map(([id, status]) => ({ id, object: 'refund', status, amount: 40000, currency: 'hkd', payment_intent: 'pi_1' })),
  })

  it('GET /v1/refunds?payment_intent=pi_1&limit=100 with the Stripe-Account header; statuses mapped', async () => {
    const { gateway, sent } = stubbedStripe(() => ({
      status: 200,
      json: list([['re_a', 'failed'], ['re_b', 'canceled'], ['re_c', 'pending'], ['re_d', 'requires_action'], ['re_e', 'succeeded']]),
    }))
    // W6e I-3: each listed refund also carries its amount (rows now have Stripe's amount/currency).
    const hkd400 = money(40000, 'HKD')
    expect(await gateway.listRefunds({ accountRef: 'acct_1R', paymentRef: 'pi_1' })).toEqual([
      { refundRef: 're_a', status: 'failed', amount: hkd400, failure: 'other' },
      { refundRef: 're_b', status: 'failed', amount: hkd400, failure: 'other' },
      { refundRef: 're_c', status: 'pending', amount: hkd400, failure: null },
      { refundRef: 're_d', status: 'pending', amount: hkd400, failure: null },
      { refundRef: 're_e', status: 'succeeded', amount: hkd400, failure: null },
    ])
    expect(sent).toHaveLength(1)
    expect(sent[0].method).toBe('GET')
    expect(sent[0].path).toBe('/v1/refunds')
    expect(sent[0].headers.get('stripe-account')).toBe('acct_1R')
  })

  it('no refunds -> []', async () => {
    const { gateway } = stubbedStripe(() => ({ status: 200, json: list([]) }))
    expect(await gateway.listRefunds({ accountRef: 'acct_1R', paymentRef: 'pi_1' })).toEqual([])
  })

  it('more than one page -> PaymentGatewayError (cannot tell, so the caller creates nothing)', async () => {
    const { gateway } = stubbedStripe(() => ({ status: 200, json: list([['re_a', 'failed']], true) }))
    await expect(gateway.listRefunds({ accountRef: 'acct_1R', paymentRef: 'pi_1' })).rejects.toBeInstanceOf(PaymentGatewayError)
  })

  it('a Stripe failure is a PaymentGatewayError with no Stripe text', async () => {
    const { gateway } = stubbedStripe(() => stripeError(500, 'api_error', 'Something about acct_1R went wrong'))
    const err = await gateway.listRefunds({ accountRef: 'acct_1R', paymentRef: 'pi_1' }).catch((e) => e)
    expect(err).toBeInstanceOf(PaymentGatewayError)
    expect(err.code).toBe('unavailable')
    expect(err.message).not.toContain('acct_1R')
  })
})

describe('W6e: refund amounts and idempotency conflicts (review W6cd I-3, N-1)', () => {
  const refundCall = (gateway: ReturnType<typeof stubbedStripe>['gateway']) =>
    gateway.refund({ accountRef: 'acct_1R', paymentRef: 'pi_1', amount: money(40000, 'HKD'), idempotencyKey: 'refund:d1:1' }).catch((e) => e)

  it('I-3: listRefunds maps each refund\'s amount and currency (minor units, upper-case ISO)', async () => {
    const { gateway } = stubbedStripe(() => ({
      status: 200,
      json: {
        object: 'list', has_more: false, url: '/v1/refunds',
        data: [
          { id: 're_part', object: 'refund', status: 'succeeded', amount: 10000, currency: 'hkd', payment_intent: 'pi_1' },
          { id: 're_pend', object: 'refund', status: 'pending', amount: 30000, currency: 'hkd', payment_intent: 'pi_1' },
        ],
      },
    }))
    expect(await gateway.listRefunds({ accountRef: 'acct_1R', paymentRef: 'pi_1' })).toEqual([
      { refundRef: 're_part', status: 'succeeded', amount: money(10000, 'HKD'), failure: null },
      { refundRef: 're_pend', status: 'pending', amount: money(30000, 'HKD'), failure: null },
    ])
  })

  it('N-1: an idempotency_error (StripeIdempotencyError) -> unavailable', async () => {
    const { gateway } = stubbedStripe(() => stripeError(400, 'idempotency_error', 'Keys for idempotent requests can only be used with the same parameters'))
    const err = await refundCall(gateway)
    expect(err.code).toBe('unavailable')
    expect(err.message).toBe('stripe refunds.create StripeIdempotencyError http_400')
  })

  it('a permission error (StripePermissionError, e.g. a disconnected account) -> rejected', async () => {
    const { gateway } = stubbedStripe(() => stripeError(403, 'invalid_request_error', 'The provided key does not have access to account acct_1R', 'account_invalid'))
    const err = await refundCall(gateway)
    expect(err.code).toBe('rejected')
    expect(err.message).not.toContain('acct_1R')
  })
})

const signed = (event: Record<string, unknown>, secret = WHSEC) => {
  const payload = JSON.stringify({ object: 'event', api_version: Stripe.API_VERSION, created: 1, livemode: false, ...event })
  return { rawBody: payload, headers: new Headers({ 'stripe-signature': Stripe.webhooks.generateTestHeaderString({ payload, secret }) }) }
}

/** `created: 1` in every signed() event. */
const T1 = '1970-01-01T00:00:01.000Z'

describe('parseWebhook: signature on the raw body, then normalised (R48, R51)', () => {
  const { gateway } = stubbedStripe(() => ({ status: 500, json: {} }))

  it('W6-fix F6: occurredAt is the event\'s created time', () => {
    expect(gateway.parseWebhook(signed({ id: 'evt_t', type: 'account.application.deauthorized', account: 'acct_1R', created: 1_764_583_200, data: { object: { id: 'ca_1', object: 'application' } } }))).toEqual([
      { type: 'account_deauthorized', eventId: 'evt_t', livemode: false, accountRef: 'acct_1R', occurredAt: '2025-12-01T10:00:00.000Z' },
    ])
  })

  it('maps the six subscribed types', () => {
    const completed = signed({
      id: 'evt_1', type: 'checkout.session.completed', account: 'acct_1R',
      data: { object: { id: 'cs_1', object: 'checkout.session', amount_total: 40000, currency: 'hkd', payment_status: 'paid', payment_intent: 'pi_1', metadata: { booking_id: 'b' } } },
    })
    expect(gateway.parseWebhook(completed)).toEqual([
      { type: 'payment_succeeded', eventId: 'evt_1', livemode: false, accountRef: 'acct_1R', occurredAt: T1, sessionRef: 'cs_1', paymentRef: 'pi_1', amount: { amountMinor: 40000, currency: 'HKD' }, paid: true },
    ])
    expect(gateway.parseWebhook(signed({ id: 'evt_2', type: 'checkout.session.expired', account: 'acct_1R', data: { object: { id: 'cs_1', object: 'checkout.session' } } }))).toEqual([
      { type: 'payment_expired', eventId: 'evt_2', livemode: false, accountRef: 'acct_1R', occurredAt: T1, sessionRef: 'cs_1' },
    ])
    // W6-fix F1/F7: charge.refunded names no refund and fires while one is still pending: payment_refunded, never refund_succeeded.
    expect(gateway.parseWebhook(signed({ id: 'evt_3', type: 'charge.refunded', account: 'acct_1R', data: { object: { id: 'ch_1', object: 'charge', refunded: true, payment_intent: 'pi_1' } } }))).toEqual([
      { type: 'payment_refunded', eventId: 'evt_3', livemode: false, accountRef: 'acct_1R', occurredAt: T1, paymentRef: 'pi_1', fullyRefunded: true },
    ])
    expect(gateway.parseWebhook(signed({ id: 'evt_3b', type: 'charge.refunded', account: 'acct_1R', data: { object: { id: 'ch_1', object: 'charge', refunded: false, payment_intent: 'pi_1' } } }))).toEqual([
      { type: 'payment_refunded', eventId: 'evt_3b', livemode: false, accountRef: 'acct_1R', occurredAt: T1, paymentRef: 'pi_1', fullyRefunded: false },
    ])
    expect(gateway.parseWebhook(signed({ id: 'evt_4', type: 'refund.updated', account: 'acct_1R', data: { object: { id: 're_1', object: 'refund', status: 'failed', payment_intent: 'pi_1' } } }))).toEqual([
      { type: 'refund_failed', eventId: 'evt_4', livemode: false, accountRef: 'acct_1R', occurredAt: T1, paymentRef: 'pi_1', refundRef: 're_1' },
    ])
    expect(gateway.parseWebhook(signed({ id: 'evt_4b', type: 'refund.updated', account: 'acct_1R', data: { object: { id: 're_1', object: 'refund', status: 'succeeded', payment_intent: 'pi_1' } } }))).toEqual([
      { type: 'refund_succeeded', eventId: 'evt_4b', livemode: false, accountRef: 'acct_1R', occurredAt: T1, paymentRef: 'pi_1', refundRef: 're_1' },
    ])
    expect(
      gateway.parseWebhook(signed({
        id: 'evt_5', type: 'account.updated', account: 'acct_1R',
        data: { object: { id: 'acct_1R', object: 'account', charges_enabled: false, details_submitted: true, default_currency: 'hkd', requirements: { disabled_reason: 'requirements.past_due' } } },
      }))
    ).toEqual([
      { type: 'account_updated', eventId: 'evt_5', livemode: false, accountRef: 'acct_1R', occurredAt: T1, status: { chargesEnabled: false, detailsSubmitted: true, currency: 'HKD', disabledReason: 'requirements.past_due' } },
    ])
    expect(gateway.parseWebhook(signed({ id: 'evt_6', type: 'account.application.deauthorized', account: 'acct_1R', data: { object: { id: 'ca_1', object: 'application' } } }))).toEqual([
      { type: 'account_deauthorized', eventId: 'evt_6', livemode: false, accountRef: 'acct_1R', occurredAt: T1 },
    ])
  })

  it('W6c: a refund that fails after it succeeded arrives as refund.failed (refund.updated still says succeeded)', () => {
    // Shapes as Stripe test mode sent them for card 4000000000005126 (re_3Ugn6XBsmWz9nN6A1IUYuqGs, 2026-11-28):
    // refund.updated changed only destination_details (status succeeded), refund.failed 2 s later carries failed.
    expect(gateway.parseWebhook(signed({
      id: 'evt_w6c_failed', type: 'refund.failed', account: 'acct_1R',
      data: { object: { id: 're_1', object: 'refund', status: 'failed', failure_reason: 'expired_or_canceled_card', payment_intent: 'pi_1' } },
    }))).toEqual([
      { type: 'refund_failed', eventId: 'evt_w6c_failed', livemode: false, accountRef: 'acct_1R', occurredAt: T1, paymentRef: 'pi_1', refundRef: 're_1' },
    ])
    expect(gateway.parseWebhook(signed({
      id: 'evt_w6c_updated', type: 'refund.updated', account: 'acct_1R',
      data: { object: { id: 're_1', object: 'refund', status: 'succeeded', payment_intent: 'pi_1' } },
    }))).toEqual([
      { type: 'refund_succeeded', eventId: 'evt_w6c_updated', livemode: false, accountRef: 'acct_1R', occurredAt: T1, paymentRef: 'pi_1', refundRef: 're_1' },
    ])
    // refund.failed only ever names a failed refund; any other status settles nothing.
    expect(gateway.parseWebhook(signed({
      id: 'evt_w6c_odd', type: 'refund.failed', account: 'acct_1R', data: { object: { id: 're_1', object: 'refund', status: 'succeeded', payment_intent: 'pi_1' } },
    }))).toEqual([])
  })

  it('unknown types map to nothing (the route answers 200)', () => {
    expect(gateway.parseWebhook(signed({ id: 'evt_7', type: 'customer.created', data: { object: { id: 'cus_1', object: 'customer' } } }))).toEqual([])
  })

  it('missing, wrong-secret or tampered signatures throw WebhookSignatureError', () => {
    const good = signed({ id: 'evt_8', type: 'customer.created', data: { object: { id: 'cus_1', object: 'customer' } } })
    expect(() => gateway.parseWebhook({ rawBody: good.rawBody, headers: new Headers() })).toThrow(WebhookSignatureError)
    expect(() => gateway.parseWebhook(signed({ id: 'evt_9', type: 'customer.created', data: { object: {} } }, 'whsec_other'))).toThrow(WebhookSignatureError)
    expect(() => gateway.parseWebhook({ rawBody: good.rawBody.replace('evt_8', 'evt_X'), headers: good.headers })).toThrow(WebhookSignatureError)
  })
})

describe('R49 through the Stripe adapter: metadata is never a lookup key', () => {
  it("a correctly signed completed session carrying another tenant's booking id in metadata, with a session id we never stored -> no change", async () => {
    const { gateway } = stubbedStripe(() => ({ status: 500, json: {} }))
    const ledger = new FakeDepositLedger(() => NOW)
    const { log, lines } = memoryLog()
    const victim = await ledger.insertWithDeposit(
      { restaurantId: 'rest-victim', memberId: null, phone: '+85291234567', name: 'v', partySize: 2, bookingDate: '2026-12-24', bookingTime: '19:00', notes: null, source: 'chat', campaignId: null, token: null },
      { periodKey: null, periodFirst: null, periodLast: null, perSlot: null, perMeal: null, tableMinutes: null },
      { id: 'dep-victim', providerCode: 'stripe', accountId: 'a', providerAccountId: 'acct_1VICTIM', amount: money(20000, 'HKD'), holdExpiresAt: new Date(NOW.getTime() + 1_800_000).toISOString(), linkTokenHash: 'f'.repeat(64) },
      null
    )
    if (!victim.ok) throw new Error('seed failed')
    await ledger.attachSession('dep-victim', { sessionRef: 'cs_ours', url: 'https://checkout.stripe.com/c/pay/cs_ours' })
    const attack = signed({
      id: 'evt_attack', type: 'checkout.session.completed', account: 'acct_1ATTACKER',
      data: { object: { id: 'cs_attackers_own', object: 'checkout.session', amount_total: 20000, currency: 'hkd', payment_status: 'paid', payment_intent: 'pi_a', metadata: { booking_id: victim.booking.id, deposit_id: 'dep-victim' } } },
    })
    const registry = createPaymentGatewayRegistry({ stripe: () => gateway })
    const out = await processPaymentWebhook(
      { gateway, claims: new FakeWebhookClaims(), deposits: ledger, registry, accounts: new MemoryMerchantAccountStore(), now: () => NOW, log },
      attack
    )
    // Review finding 7: a session we never stored is not ours: ignored with an info line, no change.
    expect(out.body).toEqual({ received: true, outcomes: ['ignored'] })
    expect(ledger.booking(victim.booking.id)?.status).toBe('awaiting_deposit')
    expect(ledger.deposits.get('dep-victim')?.status).toBe('awaiting')
    expect(lines).toContainEqual({ level: 'info', event: 'payment.unrelated_session', data: { eventId: 'evt_attack', sessionRef: 'cs_attackers_own' } })
  })
})

describe('R50 / R63: settings are checked at construction', () => {
  it('key prefix must match the mode, or construction throws', () => {
    expect(() => createStripeGateway({ secretKey: 'sk_live_abc', webhookSecret: WHSEC, mode: 'test' })).toThrow(StripeConfigError)
    expect(() => createStripeGateway({ secretKey: 'rk_test_abc', webhookSecret: WHSEC, mode: 'live' })).toThrow(StripeConfigError)
    expect(createStripeGateway({ secretKey: 'rk_test_abc', webhookSecret: WHSEC, mode: 'test' }).livemode).toBe(false)
    expect(createStripeGateway({ secretKey: 'rk_live_abc', webhookSecret: WHSEC, mode: 'live' }).livemode).toBe(true)
  })
  it('missing key, secret or mode, or a malformed one, throws without echoing the value', () => {
    expect(() => stripeGatewayFromEnv({ STRIPE_WEBHOOK_SECRET: WHSEC, STRIPE_MODE: 'test' })).toThrow('STRIPE_SECRET_KEY is not set')
    expect(() => stripeGatewayFromEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_MODE: 'test' })).toThrow('STRIPE_WEBHOOK_SECRET is not set')
    expect(() => stripeGatewayFromEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: WHSEC })).toThrow('STRIPE_MODE')
    expect(() => parseStripeSettings({ STRIPE_SECRET_KEY: 'pk_test_abc', STRIPE_WEBHOOK_SECRET: WHSEC, STRIPE_MODE: 'test' })).toThrow(StripeConfigError)
    const err = (() => {
      try {
        parseStripeSettings({ STRIPE_SECRET_KEY: 'sk_live_SECRETVALUE', STRIPE_WEBHOOK_SECRET: WHSEC, STRIPE_MODE: 'test' })
      } catch (e) {
        return e as Error
      }
    })()
    expect(err?.message).not.toContain('SECRETVALUE')
  })
  it('hosted pages may only be checkout.stripe.com (R62)', () => {
    expect(stripeGatewayFromEnv({ STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: WHSEC, STRIPE_MODE: 'test' }).allowedRedirectHosts).toEqual(['checkout.stripe.com'])
  })
})

describe('BOOK-017 (R70): a failed refund carries a two-value reason, mapped from Stripe failure_reason on the READ', () => {
  const refund = (status: string, failure_reason?: string) => ({
    id: 're_1', object: 'refund', status, payment_intent: 'pi_1', amount: 40000, currency: 'hkd', ...(failure_reason ? { failure_reason } : {}),
  })

  it.each([
    ['expired_or_canceled_card', 'card_unavailable'],
    ['lost_or_stolen_card', 'card_unavailable'],
    ['declined', 'other'],
    ['insufficient_funds', 'other'],
    ['merchant_request', 'other'],
    ['charge_for_pending_refund_disputed', 'other'],
    ['unknown', 'other'],
    ['a_reason_stripe_adds_later', 'other'],
    [undefined, 'other'],
  ])('getRefundStatus: failed + failure_reason %s -> failure %s', async (reason, expected) => {
    const { gateway } = stubbedStripe(() => ({ status: 200, json: refund('failed', reason) }))
    expect(await gateway.getRefundStatus({ accountRef: 'acct_1R', refundRef: 're_1' })).toEqual({ status: 'failed', failure: expected })
  })

  it('canceled (no reason) -> failed, other; succeeded and pending -> no failure, whatever failure_reason says', async () => {
    const cases: Array<[ReturnType<typeof refund>, unknown]> = [
      [refund('canceled'), { status: 'failed', failure: 'other' }],
      [refund('succeeded', 'expired_or_canceled_card'), { status: 'succeeded', failure: null }],
      [refund('pending', 'expired_or_canceled_card'), { status: 'pending', failure: null }],
    ]
    for (const [json, expected] of cases) {
      const { gateway } = stubbedStripe(() => ({ status: 200, json }))
      expect(await gateway.getRefundStatus({ accountRef: 'acct_1R', refundRef: 're_1' })).toEqual(expected)
    }
  })

  it('listRefunds: each refund carries its failure (null unless failed); never the Stripe text', async () => {
    const { gateway } = stubbedStripe(() => ({
      status: 200,
      json: {
        object: 'list', has_more: false, url: '/v1/refunds',
        data: [
          { ...refund('failed', 'expired_or_canceled_card'), id: 're_a' },
          { ...refund('failed', 'declined'), id: 're_b' },
          { ...refund('succeeded'), id: 're_c' },
        ],
      },
    }))
    const hkd400 = money(40000, 'HKD')
    expect(await gateway.listRefunds({ accountRef: 'acct_1R', paymentRef: 'pi_1' })).toEqual([
      { refundRef: 're_a', status: 'failed', amount: hkd400, failure: 'card_unavailable' },
      { refundRef: 're_b', status: 'failed', amount: hkd400, failure: 'other' },
      { refundRef: 're_c', status: 'succeeded', amount: hkd400, failure: null },
    ])
  })

  it('a refund.failed payload carrying failure_reason normalises to no reason at all (the read decides)', () => {
    const { gateway } = stubbedStripe(() => ({ status: 500, json: {} }))
    const [event] = gateway.parseWebhook(signed({
      id: 'evt_017', type: 'refund.failed', account: 'acct_1R',
      data: { object: { id: 're_1', object: 'refund', status: 'failed', failure_reason: 'expired_or_canceled_card', payment_intent: 'pi_1' } },
    }))
    expect(Object.keys(event).sort()).toEqual(['accountRef', 'eventId', 'livemode', 'occurredAt', 'paymentRef', 'refundRef', 'type'])
  })
})
