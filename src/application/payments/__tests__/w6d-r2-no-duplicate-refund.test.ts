// BOOK-014 W6d ruling r2 (owner 2026-11-29: "if it will eventually be back,
// we need a state to record and then update. don't duplicate request").
// Before any new refund call (first refund, staff Retry, late-payment sweep,
// stalled re-drive) the app lists every refund on the payment at the provider.
// A refund that is pending or succeeded is adopted (its id and status recorded
// on an attempt), never requested twice; a new refund is created only when
// every provider refund failed or there is none. A call that errored with no
// answer (timeout) leaves the attempt 'unknown': the deposit stays
// refund_pending and the stalled re-drive reconciles it.
import { describe, it, expect } from 'vitest'
import type { RefundRequest } from '@/domain/ports/payment-gateway'
import { PaymentGatewayError } from '@/domain/ports/payment-gateway'
import { refundDeposit, retryDepositRefund } from '../deposit-decisions'
import { STALLED_REFUND_AFTER_MS, redriveStalledRefunds } from '../redrive-stalled-refunds'
import { RESTAURANT, paymentWorld } from '@/test-utils/payment-world'

const STAFF = 'staff-user-1'
type World = ReturnType<typeof paymentWorld>

const row = (w: World, id: string) => w.ledger.deposits.get(id)!

async function paidCancelled(w: World) {
  const r = await w.book()
  if (r.kind !== 'started') throw new Error(`expected started, got ${r.kind}`)
  await w.deliver(w.gateway.completeSession(r.deposit.providerSessionId!))
  w.ledger.setBookingStatus(r.booking.id, 'cancelled')
  return r
}

/** Every refunds.create the app makes, by idempotency key. `lose` makes the provider create the refund but the answer never arrive. */
function calls(w: World, lose: { next: PaymentGatewayError | null } = { next: null }) {
  const keys: string[] = []
  const original = w.gateway.refund.bind(w.gateway)
  w.gateway.refund = async (request: RefundRequest) => {
    keys.push(request.idempotencyKey)
    const result = await original(request)
    const err = lose.next
    lose.next = null
    if (err) throw err
    return result
  }
  return { keys, lose }
}

const retry = (w: World, bookingId: string) => retryDepositRefund(w.decisionDeps, { restaurantId: RESTAURANT, bookingId, actorUserId: STAFF })

/**
 * The provider made refund A (pending) but the app heard a refusal: attempt 1 failed with no id, so
 * the deposit is refund_failed while A is still live at the provider.
 */
async function failedWhileProviderHasA(w: World) {
  const s = await paidCancelled(w)
  const c = calls(w, { next: new PaymentGatewayError('rejected', 'test refund rejected') })
  w.gateway.refundOutcome = 'pending'
  await refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF, reason: 'staff' })
  expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundRef: null, refundAttempts: 1 })
  const refA = [...w.gateway.refunds.keys()][0]
  expect(w.gateway.refunds.get(refA)!.status).toBe('pending')
  return { ...s, refA, keys: c.keys }
}

describe('W6d r2: never request a refund twice', () => {
  it('Retry while the provider still has refund A pending -> no refunds.create, 409 conflict; A adopted; A succeeding later -> refunded', async () => {
    const w = paymentWorld()
    const s = await failedWhileProviderHasA(w)
    expect(s.keys).toHaveLength(1)

    expect(await retry(w, s.booking.id)).toEqual({ ok: false, reason: 'conflict', status: 'refund_pending' })
    expect(s.keys).toHaveLength(1)
    expect(w.gateway.calls.listRefunds).toBeGreaterThan(0)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: s.refA })

    // A second press while A is pending: still nothing created.
    expect(await retry(w, s.booking.id)).toMatchObject({ ok: false, reason: 'conflict' })
    expect(s.keys).toHaveLength(1)
    expect(w.gateway.refunds.size).toBe(1)

    expect((await w.deliver(w.gateway.settleRefund(s.refA, true))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundRef: s.refA })
  })

  it('Retry after A succeeded late (no webhook reached us) -> refunded, no refunds.create', async () => {
    const w = paymentWorld()
    const s = await failedWhileProviderHasA(w)
    w.gateway.refunds.get(s.refA)!.status = 'succeeded'

    expect(await retry(w, s.booking.id)).toMatchObject({ ok: true, deposit: { status: 'refunded', refundRef: s.refA } })
    expect(s.keys).toHaveLength(1)
    expect(row(w, s.deposit.id).status).toBe('refunded')
    expect(w.ledger.eventsOf(s.deposit.id).at(-1)).toBe('refund_succeeded:provider')
  })

  it('a timeout after the provider made the refund -> unknown (refund_pending); the stalled re-drive adopts it, no second create', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    const c = calls(w, { next: new PaymentGatewayError('unavailable', 'test refund timeout') })
    w.gateway.refundOutcome = 'pending'
    await refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF, reason: 'staff' })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: null, refundAttempts: 1 })
    const refA = [...w.gateway.refunds.keys()][0]

    w.advance(STALLED_REFUND_AFTER_MS + 60_000)
    expect(await redriveStalledRefunds(w.redriveDeps)).toEqual({ refundsRedriven: 1, lateRefundsRetried: 0 })
    expect(c.keys).toEqual([`refund:${s.deposit.id}:1`])
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: refA, refundAttempts: 1 })

    expect((await w.deliver(w.gateway.settleRefund(refA, true))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundRef: refA })
  })

  it('a timeout with nothing at the provider -> the stalled re-drive creates once with the SAME key', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    const c = calls(w)
    w.gateway.failNext('refund', 'unavailable')
    await refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF, reason: 'staff' })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: null })

    w.advance(STALLED_REFUND_AFTER_MS + 60_000)
    await redriveStalledRefunds(w.redriveDeps)
    expect(c.keys).toEqual([`refund:${s.deposit.id}:1`, `refund:${s.deposit.id}:1`])
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundAttempts: 1 })
  })

  it('every provider refund failed -> exactly one new refunds.create (attempt 2, new key)', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    const c = calls(w)
    w.gateway.refundOutcome = 'failed'
    await refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF, reason: 'staff' })
    expect(row(w, s.deposit.id).status).toBe('refund_failed')

    w.gateway.refundOutcome = 'pending'
    expect(await retry(w, s.booking.id)).toMatchObject({ ok: true, deposit: { status: 'refund_pending', refundAttempts: 2 } })
    expect(c.keys).toEqual([`refund:${s.deposit.id}:1`, `refund:${s.deposit.id}:2`])
    // A second press while B is pending creates nothing.
    expect(await retry(w, s.booking.id)).toMatchObject({ ok: false, reason: 'conflict', status: 'refund_pending' })
    expect(c.keys).toHaveLength(2)
  })

  it('the provider cannot list refunds -> nothing is created; the attempt stays unknown (refund_pending) for the re-drive', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundOutcome = 'failed'
    await refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF, reason: 'staff' })
    const c = calls(w)
    w.gateway.failNext('listRefunds', 'unavailable')
    await retry(w, s.booking.id)
    expect(c.keys).toEqual([])
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundAttempts: 2, refundRef: null })
  })
})
