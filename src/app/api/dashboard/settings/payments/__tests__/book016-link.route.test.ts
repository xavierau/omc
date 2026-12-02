// BOOK-016 (spec AC-2, AC-3, AC-5; threat R71, R72, R74): the two link routes.
// POST link starts (admin only, restaurant from the session); GET
// link/return is Stripe's redirect (admin only, the state must be this
// admin's and restaurant's; a restaurant_id in the query is never read).
// Through the routes with the test adapter and the real payment logger.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
// BOOK-021: the DEPOSITS_ENABLED switch: on for every restaurant unless a case lists it as off.
const depositsSwitch = vi.hoisted(() => ({ off: new Set<string>() }))
vi.mock('@/infrastructure/config/deposits-switch', () => ({
  depositsEnabledFor: (id: string) => !depositsSwitch.off.has(id),
  depositsEnabledAnywhere: () => true,
}))
vi.mock('@/application/payments/payment-deps', () => ({ linkPaymentAccountDeps: vi.fn() }))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { linkPaymentAccountDeps } from '@/application/payments/payment-deps'
import { createPaymentGatewayRegistry } from '@/infrastructure/payments/registry'
import { createPaymentLogger } from '@/infrastructure/payments/payment-logger'
import { TestPaymentGateway } from '@/infrastructure/payments/test/test-gateway'
import { MemoryMerchantAccountStore } from '@/infrastructure/payments/test/memory-account-store'
import { MemoryLinkAudit, MemoryLinkStateStore } from '@/infrastructure/payments/test/memory-link-store'
import { mintLinkState } from '@/domain/services/payment-link-state'
import { POST } from '../link/route'
import { GET } from '../link/return/route'

const RID = 'rest-1'
const APP = 'https://app.example.test'
let gateway: TestPaymentGateway
let accounts: MemoryMerchantAccountStore
let states: MemoryLinkStateStore
let audit: MemoryLinkAudit
let logged: string[]

function as(role: string, restaurantId = RID, userId = 'u-admin') {
  vi.mocked(getTenantContext).mockResolvedValue({ userId, restaurantId, role, tenantStatus: 'active' })
}

const start = () => POST()
const back = (query: Record<string, string>) =>
  GET(new NextRequest(`${APP}/api/dashboard/settings/payments/link/return?${new URLSearchParams(query)}`))

async function startedState(): Promise<string> {
  const res = await start()
  expect(res.status).toBe(200)
  const { url } = (await res.json()) as { url: string }
  return new URL(url).searchParams.get('state')!
}

const landedOn = (res: Response) => res.headers.get('location')

beforeEach(() => {
  vi.clearAllMocks()
  depositsSwitch.off = new Set()
  vi.stubEnv('NEXT_PUBLIC_APP_URL', APP)
  gateway = new TestPaymentGateway({ secret: 's' })
  accounts = new MemoryMerchantAccountStore()
  states = new MemoryLinkStateStore()
  audit = new MemoryLinkAudit()
  logged = []
  const sink = { info: (m: string) => logged.push(m), warn: (m: string) => logged.push(m), error: (m: string) => logged.push(m) }
  vi.mocked(linkPaymentAccountDeps).mockReturnValue({
    registry: createPaymentGatewayRegistry({ test: () => gateway }), accounts, onboardingProvider: 'test', appBaseUrl: APP,
    now: () => new Date(), log: createPaymentLogger(sink), states, audit, newState: mintLinkState,
  })
})

afterEach(() => vi.unstubAllEnvs())

describe('POST /api/dashboard/settings/payments/link (R72)', () => {
  it('unauthenticated → 401, no state, no provider call', async () => {
    vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Unauthorized', 401))
    expect((await start()).status).toBe(401)
    expect(states.rows.size).toBe(0)
    expect(gateway.calls.linkAuthorizationUrl).toBe(0)
  })

  it('staff (non-admin) → 403, no state, no provider call', async () => {
    as('staff')
    expect((await start()).status).toBe(403)
    expect(states.rows.size).toBe(0)
    expect(gateway.calls.linkAuthorizationUrl).toBe(0)
  })

  it('admin → 200 {url} to the provider’s approve page with a state bound to the session admin and restaurant', async () => {
    as('admin')
    const state = await startedState()
    expect([...states.rows.values()]).toMatchObject([{ userId: 'u-admin', restaurantId: RID }])
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('already active → 409; provider down → 502 provider_unavailable', async () => {
    as('admin')
    accounts.seed({ restaurantId: RID, providerAccountId: 'acct_A', status: 'active', chargesEnabled: true, currency: 'HKD' })
    const active = await start()
    expect(active.status).toBe(409)
    expect(await active.json()).toEqual({ error: 'already_active' })
    accounts.rows.clear()
    gateway.failNext('linkAuthorizationUrl')
    const down = await start()
    expect(down.status).toBe(502)
    expect(await down.json()).toEqual({ error: 'provider_unavailable' })
  })
})

describe('GET /api/dashboard/settings/payments/link/return (R71, R72)', () => {
  it('the round trip: 303 to Settings → Booking ?payments=linked, account stored for the session restaurant', async () => {
    as('admin')
    const state = await startedState()
    const code = gateway.approveLink('acct_existing')
    const res = await back({ state, code, scope: 'read_write' })
    expect(res.status).toBe(303)
    expect(landedOn(res)).toBe(`${APP}/dashboard/setup/bookings?payments=linked`)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await accounts.findForRestaurant(RID)).toMatchObject({ providerAccountId: 'acct_existing', status: 'active' })
    expect(audit.entries).toHaveLength(1)
  })

  it('a restaurant_id in the query is ignored: the account lands on the session restaurant', async () => {
    as('admin')
    const state = await startedState()
    const res = await back({ state, code: gateway.approveLink('acct_existing'), restaurant_id: 'rest-victim', account: 'acct_evil' })
    expect(landedOn(res)).toContain('payments=linked')
    expect(await accounts.findForRestaurant('rest-victim')).toBeNull()
    expect(await accounts.findForRestaurant(RID)).toMatchObject({ providerAccountId: 'acct_existing' })
  })

  it('unauthenticated → 401; staff → 403; the state is not consumed and no code is traded', async () => {
    as('admin')
    const state = await startedState()
    const code = gateway.approveLink('acct_existing')
    vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Unauthorized', 401))
    expect((await back({ state, code })).status).toBe(401)
    as('staff')
    expect((await back({ state, code })).status).toBe(403)
    expect(gateway.calls.completeLink).toBe(0)
    expect(accounts.rows.size).toBe(0)
    as('admin')
    expect(landedOn(await back({ state, code }))).toContain('payments=linked') // still usable by its owner
  })

  it('another admin of the same restaurant returning with the state → link_expired, nothing stored', async () => {
    as('admin', RID, 'u-attacker')
    const state = await startedState()
    const code = gateway.approveLink('acct_attacker')
    as('admin', RID, 'u-admin')
    expect(landedOn(await back({ state, code }))).toBe(`${APP}/dashboard/setup/bookings?payments=link_expired`)
    expect(accounts.rows.size).toBe(0)
    expect(gateway.calls.completeLink).toBe(0)
  })

  it('missing, unknown and reused states → link_expired', async () => {
    as('admin')
    const state = await startedState()
    const code = gateway.approveLink('acct_existing')
    expect(landedOn(await back({ code }))).toContain('payments=link_expired')
    expect(landedOn(await back({ state: mintLinkState(), code }))).toContain('payments=link_expired')
    expect(landedOn(await back({ state, code }))).toContain('payments=linked')
    expect(landedOn(await back({ state, code }))).toContain('payments=link_expired')
    expect(gateway.calls.completeLink).toBe(1)
  })

  it('cancelled at Stripe → link_cancelled; nothing stored', async () => {
    as('admin')
    const state = await startedState()
    const res = await back({ state, error: 'access_denied', error_description: 'The user denied your request' })
    expect(landedOn(res)).toContain('payments=link_cancelled')
    expect(accounts.rows.size).toBe(0)
  })

  it('R74: neither the code nor the state is in the log or the redirect', async () => {
    as('admin')
    const state = await startedState()
    const code = gateway.approveLink('acct_existing', { currency: 'USD' })
    const res = await back({ state, code })
    expect(landedOn(res)).toContain('payments=link_currency')
    const forged = await back({ state: mintLinkState(), code: 'ac_attacker_code_1' })
    for (const r of [res, forged]) {
      expect(landedOn(r)).not.toContain(code)
      expect(landedOn(r)).not.toContain(state)
    }
    const all = logged.join('\n')
    expect(logged.length).toBeGreaterThan(0)
    for (const secret of [code, state, 'ac_attacker_code_1']) expect(all).not.toContain(secret)
  })
})

describe('BOOK-021 (spec AC-3; threat R79): DEPOSITS_ENABLED leaves the restaurant off', () => {
  it('link and link/return -> 404; no state is stored and no provider call', async () => {
    as('admin')
    depositsSwitch.off = new Set([RID])
    const res = await start()
    expect(res.status).toBe(404)
    const landing = await back({ state: 'x'.repeat(43), code: 'ac_123' })
    expect(landing.status).toBe(404)
    expect(await landing.json()).toEqual({ error: 'not_found' })
    expect(states.rows.size).toBe(0)
    expect(audit.entries).toHaveLength(0)
  })
})
