// BOOK-016 (threat R71, R74, R75): the Stripe adapter's Connect OAuth for
// Standard accounts (docs.stripe.com/connect/oauth-standard-accounts,
// docs.stripe.com/connect/oauth-reference), with the real SDK and a stubbed
// HTTP client: no network, no real key or client id.
import { describe, it, expect } from 'vitest'
import Stripe from 'stripe'
import { createStripeGateway, stripeGatewayFromEnv } from '../stripe-gateway'
import { parseConnectClientId } from '../stripe-config'
import { PaymentGatewayError } from '@/domain/ports/payment-gateway'
import { createPaymentLogger } from '@/infrastructure/payments/payment-logger'

const KEY = 'sk_test_51FAKEkeyForUnitTestsOnly000000'
const WHSEC = 'whsec_unit_test_secret_000000000000'
const CLIENT_ID = 'ca_FAKEclientIdForUnitTests000'
const STATE = 'Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFyYmE'
const REDIRECT = 'https://app.example.test/api/dashboard/settings/payments/link/return'

interface Sent {
  method: string
  host: string
  path: string
  headers: Headers
  body: URLSearchParams
}

function stubbedStripe(reply: (req: Sent) => { status: number; json: unknown }, connectClientId: string | null = CLIENT_ID) {
  const sent: Sent[] = []
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const req: Sent = {
      method: init?.method ?? 'GET',
      host: url.host,
      path: url.pathname,
      headers: new Headers(init?.headers as HeadersInit),
      body: new URLSearchParams(typeof init?.body === 'string' ? init.body : ''),
    }
    sent.push(req)
    const r = reply(req)
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
  }) as typeof fetch
  const gateway = createStripeGateway({
    secretKey: KEY, webhookSecret: WHSEC, mode: 'test', connectClientId, httpClient: Stripe.createFetchHttpClient(fetchFn),
  })
  return { gateway, sent }
}

const TOKEN_ANSWER = {
  access_token: 'sk_test_ACCESStokenFromOauth000',
  refresh_token: 'rt_REFRESHtokenFromOauth000',
  token_type: 'bearer',
  stripe_publishable_key: 'pk_test_PUBLISHABLE000',
  stripe_user_id: 'acct_1LINKEDexisting',
  scope: 'read_write',
  livemode: false,
}

describe('linkAuthorizationUrl: connect.stripe.com/oauth/authorize', () => {
  it('response_type=code, our client id, scope read_write, the state and the registered redirect URI; nothing about the restaurant', async () => {
    const { gateway, sent } = stubbedStripe(() => ({ status: 500, json: {} }))
    const { url } = await gateway.linkAuthorizationUrl({ state: STATE, redirectUrl: REDIRECT })
    const u = new URL(url)
    expect(`${u.origin}${u.pathname}`).toBe('https://connect.stripe.com/oauth/authorize')
    expect(Object.fromEntries(u.searchParams)).toEqual({
      response_type: 'code', client_id: CLIENT_ID, scope: 'read_write', state: STATE, redirect_uri: REDIRECT,
    })
    expect(url).not.toContain('stripe_user')
    expect(sent).toEqual([]) // building the URL calls nothing
  })

  it('no client id → unavailable (the rest of Stripe still works)', async () => {
    const { gateway } = stubbedStripe(() => ({ status: 500, json: {} }), null)
    await expect(gateway.linkAuthorizationUrl({ state: STATE, redirectUrl: REDIRECT })).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('completeLink: POST connect.stripe.com/oauth/token (R74)', () => {
  it('trades the code with the platform key and returns ONLY the account id', async () => {
    const { gateway, sent } = stubbedStripe(() => ({ status: 200, json: TOKEN_ANSWER }))
    const result = await gateway.completeLink({ code: 'ac_TESTcode123' })
    expect(result).toEqual({ accountRef: 'acct_1LINKEDexisting' })
    expect(Object.keys(result)).toEqual(['accountRef'])
    expect(JSON.stringify(result)).not.toMatch(/sk_test_ACCESS|rt_REFRESH|pk_test/)
    const [req] = sent
    expect(req.method).toBe('POST')
    expect(req.host).toBe('connect.stripe.com')
    expect(req.path).toBe('/oauth/token')
    expect(req.headers.get('authorization')).toBe(`Bearer ${KEY}`)
    expect(req.headers.get('stripe-account')).toBeNull()
    expect(Object.fromEntries(req.body)).toEqual({ grant_type: 'authorization_code', code: 'ac_TESTcode123' })
  })

  it('an invalid or used code → rejected; the error carries no Stripe text, code or token', async () => {
    const { gateway } = stubbedStripe(() => ({
      status: 400, json: { error: 'invalid_grant', error_description: 'Authorization code does not exist: ac_TESTcode123' },
    }))
    const err = await gateway.completeLink({ code: 'ac_TESTcode123' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PaymentGatewayError)
    expect((err as PaymentGatewayError).code).toBe('rejected')
    expect((err as Error).message).not.toContain('ac_TESTcode123')
    expect((err as Error).message).not.toContain('does not exist')
  })

  it('Stripe down → unavailable', async () => {
    const { gateway } = stubbedStripe(() => ({ status: 503, json: { error: { type: 'api_error', message: 'down' } } }))
    await expect(gateway.completeLink({ code: 'ac_x' })).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('an answer without an account id → rejected', async () => {
    const { gateway } = stubbedStripe(() => ({ status: 200, json: { ...TOKEN_ANSWER, stripe_user_id: undefined } }))
    await expect(gateway.completeLink({ code: 'ac_x' })).rejects.toMatchObject({ code: 'rejected' })
  })

  it('the payment log redacts OAuth codes and refresh tokens as well as keys', () => {
    const out: string[] = []
    const log = createPaymentLogger({ info: (m: string) => out.push(m), warn: (m: string) => out.push(m), error: (m: string) => out.push(m) })
    log('error', 'x', { a: 'code ac_TESTcode123', b: { c: TOKEN_ANSWER } })
    expect(out[0]).not.toMatch(/ac_TESTcode123|rt_REFRESH|sk_test_ACCESS/)
    expect(out[0]).toContain('acct_1LINKEDexisting') // the account id is not a secret
  })
})

describe('revokeLink: POST connect.stripe.com/oauth/deauthorize (R75)', () => {
  it('sends our client id and the account id', async () => {
    const { gateway, sent } = stubbedStripe(() => ({ status: 200, json: { stripe_user_id: 'acct_1USD' } }))
    await gateway.revokeLink({ accountRef: 'acct_1USD' })
    const [req] = sent
    expect(`${req.host}${req.path}`).toBe('connect.stripe.com/oauth/deauthorize')
    expect(Object.fromEntries(req.body)).toEqual({ client_id: CLIENT_ID, stripe_user_id: 'acct_1USD' })
  })
})

describe('STRIPE_CONNECT_CLIENT_ID', () => {
  it('accepts a ca_ id; anything else (or unset) is null', () => {
    expect(parseConnectClientId({ STRIPE_CONNECT_CLIENT_ID: ` ${CLIENT_ID} ` })).toBe(CLIENT_ID)
    expect(parseConnectClientId({})).toBeNull()
    expect(parseConnectClientId({ STRIPE_CONNECT_CLIENT_ID: 'sk_test_oops' })).toBeNull()
  })

  it('the env factory wires it, and a missing one leaves the adapter usable', async () => {
    const env = { STRIPE_SECRET_KEY: KEY, STRIPE_WEBHOOK_SECRET: WHSEC, STRIPE_MODE: 'test' }
    const linked = stripeGatewayFromEnv({ ...env, STRIPE_CONNECT_CLIENT_ID: CLIENT_ID })
    expect(new URL((await linked.linkAuthorizationUrl({ state: STATE, redirectUrl: REDIRECT })).url).searchParams.get('client_id')).toBe(CLIENT_ID)
    const without = stripeGatewayFromEnv(env)
    expect(without.code).toBe('stripe')
    await expect(without.linkAuthorizationUrl({ state: STATE, redirectUrl: REDIRECT })).rejects.toMatchObject({ code: 'unavailable' })
  })
})
