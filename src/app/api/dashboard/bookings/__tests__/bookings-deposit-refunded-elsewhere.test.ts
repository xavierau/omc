/**
 * BOOK-017 (threat R67, R68, R69): POST /api/dashboard/bookings/[id]/deposit/refunded-elsewhere,
 * with exactly the auth and response shape of /deposit/keep. Run for real over
 * the in-memory deposit ledger and the test provider adapter; only the session is faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { paymentWorld, RESTAURANT, OTHER_RESTAURANT } from '@/test-utils/payment-world'
import type { DepositDecisionDeps } from '@/application/payments/deposit-decisions'
import { refundDeposit } from '@/application/payments/deposit-decisions'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'

const world: { decisions: DepositDecisionDeps | null } = { decisions: null }

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
// BOOK-021: the DEPOSITS_ENABLED switch; on unless a BOOK-021 case turns it off.
const depositsSwitch = vi.hoisted(() => ({ on: true }))
vi.mock('@/infrastructure/config/deposits-switch', () => ({
  depositsEnabledFor: () => depositsSwitch.on,
  depositsEnabledAnywhere: () => depositsSwitch.on,
}))
vi.mock('@/application/payments/payment-deps', () => ({ depositDecisionDeps: () => world.decisions }))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { POST as elsewhereRoute } from '../[id]/deposit/refunded-elsewhere/route'
import { POST as keepRoute } from '../[id]/deposit/keep/route'
import { POST as refundRoute } from '../[id]/deposit/refund/route'

const STAFF = '7c0f4a3e-0000-4000-8000-0000000017bb'
let pw: ReturnType<typeof paymentWorld>

function as(restaurantId = RESTAURANT, role = 'staff') {
  vi.mocked(getTenantContext).mockResolvedValue({ userId: STAFF, restaurantId, role, tenantStatus: 'active' })
}

beforeEach(() => {
  depositsSwitch.on = true
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  pw = paymentWorld()
  world.decisions = pw.decisionDeps
  as()
})

const post = (route: typeof elsewhereRoute, id: string) => route(new Request('http://localhost/x', { method: 'POST' }), { params: Promise.resolve({ id }) })

/** A booking whose deposit refund failed at the provider with a closed card (refund_failed). */
async function closedCard(): Promise<{ bookingId: string; depositId: string }> {
  const r = await pw.book()
  if (r.kind !== 'started') throw new Error(r.kind)
  await pw.deliver(pw.gateway.completeSession(r.deposit.providerSessionId!))
  pw.ledger.setBookingStatus(r.booking.id, 'cancelled')
  await refundDeposit(pw.decisionDeps, { restaurantId: RESTAURANT, bookingId: r.booking.id, actorUserId: STAFF, reason: 'staff' })
  await pw.deliver(pw.gateway.settleRefund(pw.ledger.deposits.get(r.deposit.id)!.refundRef!, false, 'card_unavailable'))
  expect(pw.ledger.deposits.get(r.deposit.id)!.status).toBe('refund_failed')
  return { bookingId: r.booking.id, depositId: r.deposit.id }
}

describe('POST /deposit/refunded-elsewhere (R67, R68, R69)', () => {
  it('200 {deposit} with status refunded_elsewhere and the reason; the event names the session user', async () => {
    const { bookingId, depositId } = await closedCard()
    const res = await post(elsewhereRoute, bookingId)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body).toEqual({
      deposit: expect.objectContaining({ status: 'refunded_elsewhere', refundFailure: null, amount: { amountMinor: 40000, currency: 'HKD' } }),
    })
    expect(pw.ledger.events.at(-1)).toMatchObject({ depositId, type: 'refunded_elsewhere', actor: 'user', userId: STAFF })
  })

  it('a second press -> 409 {error: conflict, status: refunded_elsewhere}, nothing changes', async () => {
    const { bookingId, depositId } = await closedCard()
    expect((await post(elsewhereRoute, bookingId)).status).toBe(200)
    const events = pw.ledger.events.length
    const again = await post(elsewhereRoute, bookingId)
    expect(again.status).toBe(409)
    expect(await again.json()).toEqual({ error: 'conflict', status: 'refunded_elsewhere' })
    expect(pw.ledger.events).toHaveLength(events)
    expect(pw.ledger.deposits.get(depositId)!.status).toBe('refunded_elsewhere')
  })

  it('unauthenticated -> 401, nothing changes', async () => {
    const { bookingId, depositId } = await closedCard()
    vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Unauthorized', 401))
    const res = await post(elsewhereRoute, bookingId)
    expect(res.status).toBe(401)
    expect(pw.ledger.deposits.get(depositId)!.status).toBe('refund_failed')
  })

  it("another restaurant's staff with this booking id -> 404, no row changed", async () => {
    const { bookingId, depositId } = await closedCard()
    const before = JSON.stringify(pw.ledger.deposits.get(depositId))
    const events = pw.ledger.events.length
    as(OTHER_RESTAURANT)
    const res = await post(elsewhereRoute, bookingId)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(JSON.stringify(pw.ledger.deposits.get(depositId))).toBe(before)
    expect(pw.ledger.events).toHaveLength(events)
  })

  it('a malformed id -> 404; a role that is not staff -> 403 (as Keep)', async () => {
    expect((await post(elsewhereRoute, 'not-a-uuid')).status).toBe(404)
    const { bookingId } = await closedCard()
    as(RESTAURANT, 'viewer')
    expect((await post(elsewhereRoute, bookingId)).status).toBe((await post(keepRoute, bookingId)).status)
    expect((await post(elsewhereRoute, bookingId)).status).toBe(403)
  })
})

describe('BOOK-017 R1 F8: Retry on a closed card (POST /deposit/refund on refund_failed)', () => {
  it('409 {error: conflict, status: refund_failed}; no new attempt, no event, no provider call', async () => {
    const { bookingId, depositId } = await closedCard()
    const calls = { ...pw.gateway.calls }
    const events = pw.ledger.events.length
    const res = await post(refundRoute, bookingId)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'conflict', status: 'refund_failed' })
    expect(pw.gateway.calls).toEqual(calls)
    expect(pw.ledger.events).toHaveLength(events)
    expect(pw.ledger.deposits.get(depositId)!).toMatchObject({ status: 'refund_failed', refundAttempts: 1 })
  })
})

describe('BOOK-021 AC-4 R78: DEPOSITS_ENABLED switched off with this deposit in flight', () => {
  it('Refunded another way still works on a closed card', async () => {
    const { bookingId, depositId } = await closedCard()
    depositsSwitch.on = false
    const res = await post(elsewhereRoute, bookingId)
    expect(res.status).toBe(200)
    expect(pw.ledger.deposits.get(depositId)!.status).toBe('refunded_elsewhere')
  })
})
