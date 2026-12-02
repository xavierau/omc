/**
 * BOOK-018 (spec AC-1..AC-4; threat R67, R68, R69 on the new entry point):
 * GET /api/dashboard/bookings/hand-refunds, and BOOK-017's
 * POST /[id]/deposit/refunded-elsewhere on a lapsed booking's late payment.
 * Run for real over the in-memory deposit ledger and the test provider
 * adapter; only the session is faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { paymentWorld, RESTAURANT, OTHER_RESTAURANT } from '@/test-utils/payment-world'
import { expireDeposits } from '@/application/payments/expire-deposits'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'

const world: { pw: ReturnType<typeof paymentWorld> | null } = { pw: null }

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
// BOOK-021: the DEPOSITS_ENABLED switch; on unless a BOOK-021 case turns it off.
const depositsSwitch = vi.hoisted(() => ({ on: true }))
vi.mock('@/infrastructure/config/deposits-switch', () => ({
  depositsEnabledFor: () => depositsSwitch.on,
  depositsEnabledAnywhere: () => depositsSwitch.on,
}))
vi.mock('@/application/payments/payment-deps', () => ({
  depositDecisionDeps: () => world.pw!.decisionDeps,
  handRefundDeps: () => ({ deposits: world.pw!.ledger }),
}))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { GET as listRoute } from '../hand-refunds/route'
import { POST as elsewhereRoute } from '../[id]/deposit/refunded-elsewhere/route'

const STAFF = '7c0f4a3e-0000-4000-8000-0000000018bb'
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
  world.pw = pw
  as()
})

const close = (id: string) => elsewhereRoute(new Request('http://localhost/x', { method: 'POST' }), { params: Promise.resolve({ id }) })

/** Paid after the hold lapsed; the automatic refund failed with `failure`. The booking is lapsed. */
async function lateRefundFailed(failure: 'card_unavailable' | 'other', phone = '+85291230018') {
  const r = await pw.book({ name: 'Chan Tai Man', phone })
  if (r.kind !== 'started') throw new Error(r.kind)
  pw.gateway.completeSession(r.deposit.providerSessionId!)
  pw.advance(31 * 60_000)
  await expireDeposits(pw.expireDeps)
  pw.gateway.refundOutcome = 'failed'
  pw.gateway.refundFailure = failure
  await pw.deliver(pw.gateway.completeSession(r.deposit.providerSessionId!))
  pw.gateway.refundOutcome = 'succeeded'
  expect(pw.ledger.deposit(r.deposit.id)).toMatchObject({ status: 'refund_failed', refundReason: 'late_payment', refundFailure: failure })
  expect(pw.ledger.booking(r.booking.id)!.status).toBe('lapsed')
  return { bookingId: r.booking.id, depositId: r.deposit.id }
}

describe('GET /hand-refunds (AC-1, AC-3, AC-4, R67)', () => {
  it('200 {deposits} no-store with name, phone, amount, date, time, paidAt and reason', async () => {
    const { bookingId, depositId } = await lateRefundFailed('card_unavailable')
    const res = await listRoute()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({
      deposits: [
        {
          depositId, bookingId, bookingStatus: 'lapsed', name: 'Chan Tai Man', phone: '+85291230018', amount: { amountMinor: 40000, currency: 'HKD' },
          bookingDate: '2026-12-24', bookingTime: '19:00', paidAt: pw.ledger.deposit(depositId)!.paidAt, reason: 'card_unavailable',
        },
      ],
    })
  })

  it('AC-4: none -> {deposits: []}; a late payment that failed for another reason is not listed', async () => {
    expect(await (await listRoute()).json()).toEqual({ deposits: [] })
    await lateRefundFailed('other')
    expect(await (await listRoute()).json()).toEqual({ deposits: [] })
  })

  it("R67: another restaurant's staff do not see it", async () => {
    await lateRefundFailed('card_unavailable')
    as(OTHER_RESTAURANT)
    expect(await (await listRoute()).json()).toEqual({ deposits: [] })
  })

  it('unauthenticated -> 401; a role that is not staff -> 403', async () => {
    await lateRefundFailed('card_unavailable')
    vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Unauthorized', 401))
    expect((await listRoute()).status).toBe(401)
    as(RESTAURANT, 'viewer')
    expect((await listRoute()).status).toBe(403)
  })
})

describe('POST /[id]/deposit/refunded-elsewhere on a lapsed booking (AC-2, AC-3, R67-R69)', () => {
  it('200 refunded_elsewhere; the event names the session user; gone from the list; the booking stays lapsed', async () => {
    const { bookingId, depositId } = await lateRefundFailed('card_unavailable')
    const calls = { ...pw.gateway.calls }
    const res = await close(bookingId)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ deposit: expect.objectContaining({ status: 'refunded_elsewhere', refundReason: 'late_payment' }) })
    expect(pw.ledger.events.at(-1)).toMatchObject({ depositId, type: 'refunded_elsewhere', actor: 'user', userId: STAFF })
    expect(pw.gateway.calls).toEqual(calls)
    expect(await (await listRoute()).json()).toEqual({ deposits: [] })
    expect(pw.ledger.booking(bookingId)!.status).toBe('lapsed')
  })

  it('a second press -> 409 {status: refunded_elsewhere} ("Already closed"), nothing written', async () => {
    const { bookingId } = await lateRefundFailed('card_unavailable')
    expect((await close(bookingId)).status).toBe(200)
    const events = pw.ledger.events.length
    const again = await close(bookingId)
    expect(again.status).toBe(409)
    expect(await again.json()).toEqual({ error: 'conflict', status: 'refunded_elsewhere' })
    expect(pw.ledger.events).toHaveLength(events)
  })

  it("R67: another restaurant's staff -> 404, no row changed", async () => {
    const { bookingId, depositId } = await lateRefundFailed('card_unavailable')
    const before = JSON.stringify(pw.ledger.deposit(depositId))
    const events = pw.ledger.events.length
    as(OTHER_RESTAURANT)
    const res = await close(bookingId)
    expect(res.status).toBe(404)
    expect(JSON.stringify(pw.ledger.deposit(depositId))).toBe(before)
    expect(pw.ledger.events).toHaveLength(events)
  })

  it('unauthenticated -> 401, nothing changes', async () => {
    const { bookingId, depositId } = await lateRefundFailed('card_unavailable')
    vi.mocked(getTenantContext).mockRejectedValue(new AuthError('Unauthorized', 401))
    expect((await close(bookingId)).status).toBe(401)
    expect(pw.ledger.deposit(depositId)!.status).toBe('refund_failed')
  })

  it('AC-4: a late payment that failed for another reason -> 409, the sweep keeps it', async () => {
    const { bookingId, depositId } = await lateRefundFailed('other')
    const res = await close(bookingId)
    expect(res.status).toBe(409)
    expect(pw.ledger.deposit(depositId)!.status).toBe('refund_failed')
  })
})

describe('BOOK-021 AC-4 R78: DEPOSITS_ENABLED switched off with a hand refund owed', () => {
  it('the list still shows it and Refunded another way still closes it', async () => {
    const { bookingId, depositId } = await lateRefundFailed('card_unavailable')
    depositsSwitch.on = false
    const listed = await listRoute()
    expect(listed.status).toBe(200)
    expect((await listed.json()).deposits).toEqual([expect.objectContaining({ depositId, bookingId, reason: 'card_unavailable' })])
    expect((await close(bookingId)).status).toBe(200)
    expect(pw.ledger.deposit(depositId)!.status).toBe('refunded_elsewhere')
    expect(await (await listRoute()).json()).toEqual({ deposits: [] })
  })
})
