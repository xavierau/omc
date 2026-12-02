// BOOK-016 (spec AC-1..AC-5; threat R71, R73, R74, R75): linking a
// restaurant's EXISTING provider account through the production port, on the
// in-repo test adapter (the Stripe adapter is covered in
// stripe-link.test.ts). The provider's approve page is simulated by
// TestPaymentGateway.approveLink, which issues the one-time code.
import { describe, it, expect } from 'vitest'
import {
  LINK_RETURN_PATH,
  completePaymentLink,
  startPaymentLink,
  type CompletePaymentLinkInput,
  type LinkPaymentAccountDeps,
} from '../link-payment-account'
import { processPaymentWebhook, type ProcessPaymentWebhookDeps } from '../process-payment-webhook'
import { startDeposit } from '../start-deposit'
import { createPaymentGatewayRegistry } from '@/infrastructure/payments/registry'
import { TestPaymentGateway } from '@/infrastructure/payments/test/test-gateway'
import { MemoryMerchantAccountStore } from '@/infrastructure/payments/test/memory-account-store'
import { MemoryLinkAudit, MemoryLinkStateStore } from '@/infrastructure/payments/test/memory-link-store'
import { FakeDepositLedger, FakeWebhookClaims, memoryLog } from '@/test-utils/fake-booking-deposit'
import { hashLinkState, mintLinkState, LINK_STATE_TTL_MS } from '@/domain/services/payment-link-state'
import { isChargeable } from '@/domain/entities/merchant-payment-account'
import { mintPaymentLinkToken } from '@/domain/services/payment-link-token'
import type { DepositRule } from '@/domain/value-objects/deposit-rule'

const RID = 'rest-a'
const OTHER_RID = 'rest-b'
const ADMIN = 'user-admin'
const OTHER_ADMIN = 'user-other'
const APP = 'https://app.example.test'
const T0 = new Date('2026-12-02T10:00:00Z')
const RULE: DepositRule = { enabled: true, mode: 'per_guest', amount: 100, fromPartySize: 1, refundNote: { zh_hk: '', en: '' } }

function world() {
  let clock = T0
  const now = () => clock
  const gateway = new TestPaymentGateway({ secret: 's3cret', now })
  const registry = createPaymentGatewayRegistry({ test: () => gateway })
  const accounts = new MemoryMerchantAccountStore()
  const states = new MemoryLinkStateStore()
  const audit = new MemoryLinkAudit()
  const { log, lines } = memoryLog()
  const deps: LinkPaymentAccountDeps = {
    registry, accounts, onboardingProvider: 'test', appBaseUrl: APP, now, log, states, audit, newState: mintLinkState,
  }
  const ledger = new FakeDepositLedger(now)
  const webhookDeps: ProcessPaymentWebhookDeps = { gateway, claims: new FakeWebhookClaims(), deposits: ledger, registry, accounts, now, log }
  const event = (body: Record<string, unknown>) => processPaymentWebhook(webhookDeps, gateway.signedEvent({ livemode: false, ...body } as never))

  /** Start as `userId` of `restaurantId`; returns the state the provider will echo back. */
  async function start(userId = ADMIN, restaurantId = RID): Promise<string> {
    const result = await startPaymentLink(deps, { userId, restaurantId })
    if (result.kind !== 'redirect') throw new Error(`start: ${result.kind}`)
    return new URL(result.url).searchParams.get('state')!
  }
  const complete = (input: Partial<CompletePaymentLinkInput>) =>
    completePaymentLink(deps, { userId: ADMIN, restaurantId: RID, state: null, code: null, error: null, ...input })
  const advance = (ms: number) => {
    clock = new Date(clock.getTime() + ms)
  }
  return { gateway, registry, accounts, states, audit, deps, lines, ledger, event, start, complete, advance, now }
}

describe('start (AC-1, AC-2, R71)', () => {
  it('stores a single-use state bound to the admin and restaurant (by hash only) and returns the approve page', async () => {
    const w = world()
    const result = await startPaymentLink(w.deps, { userId: ADMIN, restaurantId: RID })
    expect(result.kind).toBe('redirect')
    if (result.kind !== 'redirect') return
    const url = new URL(result.url)
    const state = url.searchParams.get('state')!
    expect(url.searchParams.get('redirect_uri')).toBe(`${APP}${LINK_RETURN_PATH}`)
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/) // 256 bits
    expect([...w.states.rows.keys()]).toEqual([hashLinkState(state)])
    expect(w.states.rows.has(state)).toBe(false)
    expect(w.states.rows.get(hashLinkState(state))).toMatchObject({
      userId: ADMIN, restaurantId: RID, providerCode: 'test', usedAt: null, expiresAt: new Date(T0.getTime() + LINK_STATE_TTL_MS),
    })
    expect(w.accounts.rows.size).toBe(0) // nothing at the provider or in the account table until the return
  })

  it('each start gets a fresh state', async () => {
    const w = world()
    expect(await w.start()).not.toBe(await w.start())
  })

  it('an active account: already_active, no state, no provider call (Link hidden as Connect is)', async () => {
    const w = world()
    w.accounts.seed({ restaurantId: RID, providerAccountId: 'acct_A', status: 'active', chargesEnabled: true, currency: 'HKD' })
    expect(await startPaymentLink(w.deps, { userId: ADMIN, restaurantId: RID })).toEqual({ kind: 'already_active' })
    expect(w.states.rows.size).toBe(0)
    expect(w.gateway.calls.linkAuthorizationUrl).toBe(0)
  })

  it('provider unavailable → unavailable, nothing linked', async () => {
    const w = world()
    w.gateway.failNext('linkAuthorizationUrl')
    expect(await startPaymentLink(w.deps, { userId: ADMIN, restaurantId: RID })).toEqual({ kind: 'unavailable' })
    expect(w.accounts.rows.size).toBe(0)
  })

  it('no public app URL → unavailable', async () => {
    const w = world()
    expect(await startPaymentLink({ ...w.deps, appBaseUrl: '' }, { userId: ADMIN, restaurantId: RID })).toEqual({ kind: 'unavailable' })
  })
})

describe('R71: the return is refused unless the state is this admin’s and restaurant’s, unused and unexpired', () => {
  const refusedNothingStored = (w: ReturnType<typeof world>) => {
    expect(w.accounts.rows.size).toBe(0)
    expect(w.gateway.calls.completeLink).toBe(0)
    expect(w.audit.entries).toEqual([])
  }

  it('missing state', async () => {
    const w = world()
    const code = w.gateway.approveLink('acct_attacker')
    expect(await w.complete({ code })).toEqual({ outcome: 'link_expired' })
    refusedNothingStored(w)
  })

  it('unknown state (well-formed, never issued)', async () => {
    const w = world()
    const code = w.gateway.approveLink('acct_attacker')
    expect(await w.complete({ state: mintLinkState(), code })).toEqual({ outcome: 'link_expired' })
    refusedNothingStored(w)
  })

  it('reused state: the second return trades nothing (a second trade of a code would revoke the link)', async () => {
    const w = world()
    const state = await w.start()
    const code = w.gateway.approveLink('acct_existing')
    expect((await w.complete({ state, code })).outcome).toBe('linked')
    expect(await w.complete({ state, code })).toEqual({ outcome: 'link_expired' })
    expect(w.gateway.calls.completeLink).toBe(1)
    expect(w.gateway.revokedLinks.has('acct_existing')).toBe(false)
  })

  it('expired state (10 minutes)', async () => {
    const w = world()
    const state = await w.start()
    w.advance(LINK_STATE_TTL_MS)
    expect(await w.complete({ state, code: w.gateway.approveLink('acct_existing') })).toEqual({ outcome: 'link_expired' })
    refusedNothingStored(w)
  })

  it('another admin’s state (login CSRF: the attacker’s own state and code sent to our admin)', async () => {
    const w = world()
    const attackerState = await w.start(OTHER_ADMIN, RID)
    const attackerCode = w.gateway.approveLink('acct_attacker')
    expect(await w.complete({ state: attackerState, code: attackerCode })).toEqual({ outcome: 'link_expired' })
    refusedNothingStored(w)
  })

  it('another restaurant’s state (same admin, other tenant)', async () => {
    const w = world()
    const state = await w.start(ADMIN, OTHER_RID)
    expect(await w.complete({ state, code: w.gateway.approveLink('acct_existing') })).toEqual({ outcome: 'link_expired' })
    refusedNothingStored(w)
  })

  it('a refused state is spent: retrying it with the right session is refused too', async () => {
    const w = world()
    const state = await w.start()
    await completePaymentLink(w.deps, { userId: OTHER_ADMIN, restaurantId: RID, state, code: 'ac_x', error: null })
    expect(await w.complete({ state, code: w.gateway.approveLink('acct_existing') })).toEqual({ outcome: 'link_expired' })
    refusedNothingStored(w)
  })
})

describe('AC-2: linked, stored on the restaurant’s payment account with the created-account status rules', () => {
  it('an existing active HKD account → Active; deposits then start through it', async () => {
    const w = world()
    const state = await w.start()
    const code = w.gateway.approveLink('acct_existing', { chargesEnabled: true, detailsSubmitted: true, currency: 'HKD' })
    const result = await w.complete({ state, code })
    expect(result.outcome).toBe('linked')
    const stored = await w.accounts.findForRestaurant(RID)
    expect(stored).toMatchObject({ restaurantId: RID, providerCode: 'test', providerAccountId: 'acct_existing', status: 'active', chargesEnabled: true, currency: 'HKD' })
    expect(w.accounts.rows.size).toBe(1)
    expect(isChargeable(stored)).toBe(true)

    const link = mintPaymentLinkToken()
    let holds = 0
    const deposit = await startDeposit(
      { registry: w.registry, deposits: w.ledger, appBaseUrl: APP, newId: () => 'dep-1', mintToken: () => link, now: w.now, log: () => {} },
      {
        restaurantId: RID, rule: RULE, account: stored, partySize: 2, holder: 'diner', restaurantName: 'Café A', bookingDate: '2026-12-24', bookingTime: '19:00',
        insertBooking: async () => {
          holds += 1
          return { ok: false, refusal: 'full' as const }
        },
      }
    )
    expect(deposit).toEqual({ kind: 'refused', refusal: 'full' }) // the deposit path ran (not 'not_required')
    expect(holds).toBe(1)
  })

  it('a restricted account → Restricted with the provider’s reason', async () => {
    const w = world()
    const state = await w.start()
    const code = w.gateway.approveLink('acct_restricted', { chargesEnabled: false, detailsSubmitted: true, currency: 'HKD', disabledReason: 'requirements.past_due' })
    expect((await w.complete({ state, code })).outcome).toBe('linked')
    expect(await w.accounts.findForRestaurant(RID)).toMatchObject({ providerAccountId: 'acct_restricted', status: 'restricted', restrictionReason: 'requirements.past_due' })
  })

  it('replaces this restaurant’s unfinished created account (pending) on the same row; the replaced id is logged for clean-up', async () => {
    const w = world()
    const created = w.accounts.seed({ restaurantId: RID, providerAccountId: 'acct_created', status: 'pending' })
    const state = await w.start()
    expect((await w.complete({ state, code: w.gateway.approveLink('acct_existing') })).outcome).toBe('linked')
    expect(w.accounts.rows.size).toBe(1)
    expect(await w.accounts.findForRestaurant(RID)).toMatchObject({ id: created.id, providerAccountId: 'acct_existing', status: 'active' })
    expect(w.lines).toContainEqual(expect.objectContaining({ event: 'payment_link.replaced', data: expect.objectContaining({ previousProviderAccountId: 'acct_created' }) }))
  })

  it('replaces a disconnected account', async () => {
    const w = world()
    w.accounts.seed({ restaurantId: RID, providerAccountId: 'acct_old', status: 'disabled', restrictionReason: 'deauthorized' })
    const state = await w.start()
    expect((await w.complete({ state, code: w.gateway.approveLink('acct_existing') })).outcome).toBe('linked')
    expect(await w.accounts.findForRestaurant(RID)).toMatchObject({ providerAccountId: 'acct_existing', status: 'active', restrictionReason: null })
  })

  it('an account that turned active between start and return is never switched; the code is not traded', async () => {
    const w = world()
    const state = await w.start()
    w.accounts.seed({ restaurantId: RID, providerAccountId: 'acct_A', status: 'active', chargesEnabled: true, currency: 'HKD' })
    expect(await w.complete({ state, code: w.gateway.approveLink('acct_existing') })).toEqual({ outcome: 'link_active' })
    expect(w.gateway.calls.completeLink).toBe(0)
    expect(await w.accounts.findForRestaurant(RID)).toMatchObject({ providerAccountId: 'acct_A' })
  })

  it('another restaurant’s account row is untouched', async () => {
    const w = world()
    w.accounts.seed({ restaurantId: OTHER_RID, providerAccountId: 'acct_other', status: 'active', chargesEnabled: true, currency: 'HKD' })
    const state = await w.start()
    await w.complete({ state, code: w.gateway.approveLink('acct_existing') })
    expect(await w.accounts.findForRestaurant(OTHER_RID)).toMatchObject({ providerAccountId: 'acct_other', status: 'active' })
  })
})

describe('AC-3: cancelled or failed at the provider → nothing stored', () => {
  it('the admin cancels (access_denied) → link_cancelled', async () => {
    const w = world()
    const state = await w.start()
    expect(await w.complete({ state, error: 'access_denied' })).toEqual({ outcome: 'link_cancelled' })
    expect(w.accounts.rows.size).toBe(0)
    expect(w.gateway.calls.completeLink).toBe(0)
  })

  it('another provider error, or no code → link_failed', async () => {
    const w = world()
    expect(await w.complete({ state: await w.start(), error: 'invalid_scope' })).toEqual({ outcome: 'link_failed' })
    expect(await w.complete({ state: await w.start() })).toEqual({ outcome: 'link_failed' })
    expect(w.accounts.rows.size).toBe(0)
  })

  it('an invalid or expired code (the provider refuses the trade) → link_failed', async () => {
    const w = world()
    expect(await w.complete({ state: await w.start(), code: 'ac_test_never_issued' })).toEqual({ outcome: 'link_failed' })
    expect(w.accounts.rows.size).toBe(0)
  })

  it('the provider is down at the trade → link_failed', async () => {
    const w = world()
    const state = await w.start()
    const code = w.gateway.approveLink('acct_existing')
    w.gateway.failNext('completeLink')
    expect(await w.complete({ state, code })).toEqual({ outcome: 'link_failed' })
    expect(w.accounts.rows.size).toBe(0)
  })
})

describe('AC-4: a linked account disconnected from the provider’s dashboard is handled like a created one', () => {
  it('deauthorized → Disconnected, and no new deposit starts', async () => {
    const w = world()
    const state = await w.start()
    await w.complete({ state, code: w.gateway.approveLink('acct_existing') })
    const res = await w.event({ id: 'evt_deauth', type: 'account.deauthorized', account: 'acct_existing' })
    expect(res.body).toEqual({ received: true, outcomes: ['account_updated'] })
    const account = await w.accounts.findForRestaurant(RID)
    expect(account).toMatchObject({ status: 'disabled', chargesEnabled: false, restrictionReason: 'deauthorized' })

    const link = mintPaymentLinkToken()
    const deposit = await startDeposit(
      { registry: w.registry, deposits: w.ledger, appBaseUrl: APP, newId: () => 'dep-2', mintToken: () => link, now: w.now, log: () => {} },
      {
        restaurantId: RID, rule: RULE, account, partySize: 2, holder: 'diner', restaurantName: 'Café A', bookingDate: '2026-12-24', bookingTime: '19:00',
        insertBooking: async () => {
          throw new Error('must not insert a deposit hold')
        },
      }
    )
    expect(deposit).toEqual({ kind: 'not_required' })
  })
})

describe('R73: an audit row per link', () => {
  it('actor, restaurant, account row, provider account id, time', async () => {
    const w = world()
    const state = await w.start()
    await w.complete({ state, code: w.gateway.approveLink('acct_existing') })
    const stored = await w.accounts.findForRestaurant(RID)
    expect(w.audit.entries).toEqual([
      { userId: ADMIN, restaurantId: RID, accountId: stored!.id, providerCode: 'test', providerAccountId: 'acct_existing', at: T0 },
    ])
  })

  it('no audit row when nothing was linked', async () => {
    const w = world()
    await w.complete({ state: await w.start(), error: 'access_denied' })
    await w.complete({ state: mintLinkState(), code: 'ac_x' })
    expect(w.audit.entries).toEqual([])
  })

  it('a failed audit write is logged as an error; the link stands', async () => {
    const w = world()
    w.audit.failNext = true
    const state = await w.start()
    expect((await w.complete({ state, code: w.gateway.approveLink('acct_existing') })).outcome).toBe('linked')
    expect(w.lines.some((l) => l.level === 'error' && l.event === 'payment_link.audit_failed')).toBe(true)
  })
})

describe('R74: the code and anything token-like never reach the log or the store', () => {
  it('a full round trip and a refused one log neither the code nor the state', async () => {
    const w = world()
    const state = await w.start()
    const code = w.gateway.approveLink('acct_existing', { chargesEnabled: false, currency: 'HKD', disabledReason: 'requirements.past_due' })
    expect((await w.complete({ state, code })).outcome).toBe('linked')
    const state2 = await w.start()
    const code2 = w.gateway.approveLink('acct_existing2', { currency: 'USD' })
    await w.complete({ state: state2, code: code2 })
    await w.complete({ state: mintLinkState(), code: 'ac_attacker_code' })
    const logged = JSON.stringify(w.lines)
    for (const secret of [code, code2, 'ac_attacker_code', state, state2]) expect(logged).not.toContain(secret)
    const stored = JSON.stringify([...w.accounts.rows.values(), ...w.states.rows.entries(), w.audit.entries])
    for (const secret of [code, code2, state, state2]) expect(stored).not.toContain(secret)
  })
})

describe('review fixes: a traded account we do not keep is disconnected again', () => {
  it('the account status cannot be read after the trade → link_failed, revoked', async () => {
    const w = world()
    const state = await w.start()
    const code = w.gateway.approveLink('acct_existing')
    w.gateway.getAccountStatus = async () => {
      throw new Error('provider down')
    }
    expect(await w.complete({ state, code })).toEqual({ outcome: 'link_failed' })
    expect(w.accounts.rows.size).toBe(0)
    expect(w.gateway.revokedLinks.has('acct_existing')).toBe(true)
  })

  it('the store loses a race (a concurrent Create stored another account first) → link_failed, revoked, no audit', async () => {
    const w = world()
    const state = await w.start()
    const code = w.gateway.approveLink('acct_existing')
    const link = w.accounts.link.bind(w.accounts)
    w.accounts.link = async (input) => {
      w.accounts.seed({ restaurantId: RID, providerAccountId: 'acct_created_concurrently' })
      return link(input)
    }
    expect(await w.complete({ state, code })).toEqual({ outcome: 'link_failed' })
    expect(await w.accounts.findForRestaurant(RID)).toMatchObject({ providerAccountId: 'acct_created_concurrently' })
    expect(w.gateway.revokedLinks.has('acct_existing')).toBe(true)
    expect(w.audit.entries).toEqual([])
  })

  it('the row stops holding the account before its status is written → link_failed, no audit, revoked', async () => {
    const w = world()
    const state = await w.start()
    const code = w.gateway.approveLink('acct_existing')
    w.accounts.applyStatus = async () => null
    expect(await w.complete({ state, code })).toEqual({ outcome: 'link_failed' })
    expect(w.audit.entries).toEqual([])
    expect(w.lines.some((l) => l.event === 'payment_link.linked')).toBe(false)
  })

  it('a refused account this restaurant’s own DISCONNECTED row still names is revoked (no live holder)', async () => {
    const w = world()
    w.accounts.seed({ restaurantId: RID, providerAccountId: 'acct_usd_old', status: 'disabled', restrictionReason: 'deauthorized' })
    const state = await w.start()
    expect((await w.complete({ state, code: w.gateway.approveLink('acct_usd_old', { currency: 'USD' }) })).outcome).toBe('link_currency')
    expect(w.gateway.revokedLinks.has('acct_usd_old')).toBe(true)
  })
})

describe('R75: the linked account is checked before it is stored', () => {
  it('a non-HKD account → link_currency, nothing stored, the link revoked at the provider', async () => {
    const w = world()
    const state = await w.start()
    const code = w.gateway.approveLink('acct_usd', { currency: 'USD' })
    expect(await w.complete({ state, code })).toEqual({ outcome: 'link_currency' })
    expect(w.accounts.rows.size).toBe(0)
    expect(w.audit.entries).toEqual([])
    expect(w.gateway.revokedLinks.has('acct_usd')).toBe(true)
  })

  it('an account already linked to ANOTHER restaurant → link_taken; nothing stored; that restaurant’s link is NOT revoked', async () => {
    const w = world()
    w.accounts.seed({ restaurantId: OTHER_RID, providerAccountId: 'acct_shared', status: 'active', chargesEnabled: true, currency: 'HKD' })
    const state = await w.start()
    expect(await w.complete({ state, code: w.gateway.approveLink('acct_shared') })).toEqual({ outcome: 'link_taken' })
    expect(await w.accounts.findForRestaurant(RID)).toBeNull()
    expect(w.gateway.calls.revokeLink).toBe(0)
    expect(await w.accounts.findForRestaurant(OTHER_RID)).toMatchObject({ providerAccountId: 'acct_shared', status: 'active' })
  })

  it('an account with no currency yet (still being set up) → link_currency: a currency set later is never re-checked', async () => {
    const w = world()
    const state = await w.start()
    const code = w.gateway.approveLink('acct_new', { chargesEnabled: false, detailsSubmitted: false, currency: null })
    expect(await w.complete({ state, code })).toEqual({ outcome: 'link_currency' })
    expect(w.accounts.rows.size).toBe(0)
    expect(w.gateway.revokedLinks.has('acct_new')).toBe(true)
  })

  it('a non-HKD account another restaurant holds is not revoked either', async () => {
    const w = world()
    w.accounts.seed({ restaurantId: OTHER_RID, providerAccountId: 'acct_usd_shared', status: 'pending' })
    const state = await w.start()
    expect((await w.complete({ state, code: w.gateway.approveLink('acct_usd_shared', { currency: 'USD' }) })).outcome).toBe('link_taken')
    expect(w.gateway.calls.revokeLink).toBe(0)
  })

  it('this restaurant re-linking the account it already holds updates its status on the same row', async () => {
    const w = world()
    const row = w.accounts.seed({ restaurantId: RID, providerAccountId: 'acct_existing', status: 'restricted', restrictionReason: 'requirements.past_due' })
    const state = await w.start()
    expect((await w.complete({ state, code: w.gateway.approveLink('acct_existing') })).outcome).toBe('linked')
    expect(w.accounts.rows.size).toBe(1)
    expect(await w.accounts.findForRestaurant(RID)).toMatchObject({ id: row.id, providerAccountId: 'acct_existing', status: 'active' })
  })
})
