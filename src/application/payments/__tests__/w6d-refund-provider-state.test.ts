// BOOK-014 W6d (owner 2026-11-29; threat R56, R57): a refund webhook never
// settles a deposit from the event payload. Stripe events are snapshots sent
// in no guaranteed order (refund.updated succeeded and refund.failed arrive
// 2-4 s apart), so the app re-reads the refund's CURRENT status from the
// provider (PaymentGatewayPort.getRefundStatus) and settles on that; the
// payload's type only routes the event. A refund id the provider reported
// failed can never mark a deposit refunded, from any status: the staff-Retry
// race (failed -> Retry -> a late "succeeded" for the failed first refund)
// leaves the deposit refund_pending and the new attempt settles normally.
import { describe, it, expect } from 'vitest'
import { refundDeposit, retryDepositRefund } from '../deposit-decisions'
import { ACCOUNT_REF, RESTAURANT, paymentWorld } from '@/test-utils/payment-world'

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

/** Staff refund; the provider answers `outcome` at once. */
async function staffRefund(w: World, outcome: 'succeeded' | 'pending') {
  const s = await paidCancelled(w)
  w.gateway.refundOutcome = outcome
  await refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF, reason: 'staff' })
  return { ...s, refA: row(w, s.deposit.id).refundRef! }
}

/** A signed refund event as the provider sent it at some earlier moment; it does NOT change the provider's store. */
const snapshot = (w: World, s: { deposit: { id: string } }, id: string, refund: string, ok: boolean) =>
  w.gateway.signedEvent({
    id, type: 'refund.settled', livemode: false, account: ACCOUNT_REF, payment: row(w, s.deposit.id).providerPaymentRef!, refund, ok,
  })

describe('W6d: the staff-Retry race (owner 2026-11-29)', () => {
  it('A succeeded -> refunded; A failed -> refund_failed; Retry -> refund_pending (B); a late "succeeded" for A -> stays refund_pending; B settles', async () => {
    const w = paymentWorld()
    const s = await staffRefund(w, 'succeeded')
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundRef: s.refA, refundAttempts: 1 })
    // Stripe made refund.updated(succeeded) for A; its delivery is late.
    const lateSucceeded = w.gateway.settleRefund(s.refA, true)

    expect((await w.deliver(w.gateway.settleRefund(s.refA, false))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id).status).toBe('refund_failed')

    w.gateway.refundOutcome = 'pending'
    expect((await retryDepositRefund(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF })).ok).toBe(true)
    const refB = row(w, s.deposit.id).refundRef!
    expect(refB).not.toBe(s.refA)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundAttempts: 2 })
    const events = w.ledger.eventsOf(s.deposit.id).length

    expect((await w.deliver(lateSucceeded)).body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundAttempts: 2, refundRef: refB })
    expect(w.ledger.eventsOf(s.deposit.id)).toHaveLength(events)
    expect(w.lines).toContainEqual({
      level: 'warn', event: 'payment.refund_event_stale',
      data: { eventId: expect.any(String), depositId: s.deposit.id, refundRef: s.refA, eventType: 'refund_succeeded', provider: 'failed' },
    })

    expect((await w.deliver(w.gateway.settleRefund(refB, true))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundRef: refB, refundAttempts: 2 })
  })

  it('A pending; A failed -> refund_failed; Retry -> refund_pending (B); a late "succeeded" for A (the W6c open risk) -> stays refund_pending', async () => {
    const w = paymentWorld()
    const s = await staffRefund(w, 'pending')
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: s.refA })
    const lateSucceeded = w.gateway.settleRefund(s.refA, true)
    expect((await w.deliver(w.gateway.settleRefund(s.refA, false))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    w.gateway.refundOutcome = 'pending'
    await retryDepositRefund(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundAttempts: 2 })

    expect((await w.deliver(lateSucceeded)).body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundAttempts: 2 })
  })
})

describe('W6d: the provider, not the payload, decides the outcome', () => {
  it('payload says succeeded, provider says failed -> the refund_failed path', async () => {
    const w = paymentWorld()
    const s = await staffRefund(w, 'pending')
    w.gateway.refunds.get(s.refA)!.status = 'failed'
    // Changed in W6e (review W6cd I-2): the refund call itself now reads the status once; count the webhook's read only.
    const reads = w.gateway.calls.getRefundStatus

    expect((await w.deliver(snapshot(w, s, 'evt_stale_ok', s.refA, true))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundRef: s.refA })
    expect(w.ledger.eventsOf(s.deposit.id).at(-1)).toBe('refund_failed:provider')
    expect(w.gateway.calls.getRefundStatus).toBe(reads + 1)
  })

  it('payload says failed, provider says succeeded -> refunded', async () => {
    const w = paymentWorld()
    const s = await staffRefund(w, 'pending')
    w.gateway.refunds.get(s.refA)!.status = 'succeeded'
    expect((await w.deliver(snapshot(w, s, 'evt_stale_failed', s.refA, false))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id).status).toBe('refunded')
  })

  it.each([true, false])('provider says pending (payload ok=%s) -> ignored, info payment.refund_still_pending, nothing changed', async (ok) => {
    const w = paymentWorld()
    const s = await staffRefund(w, 'pending')
    const events = w.ledger.eventsOf(s.deposit.id).length

    expect((await w.deliver(snapshot(w, s, `evt_pending_${ok}`, s.refA, ok))).body).toEqual({ received: true, outcomes: ['ignored'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: s.refA })
    expect(w.ledger.eventsOf(s.deposit.id)).toHaveLength(events)
    expect(w.lines).toContainEqual({
      level: 'info', event: 'payment.refund_still_pending', data: { eventId: `evt_pending_${ok}`, depositId: s.deposit.id, refundRef: s.refA },
    })
  })

  it('getRefundStatus throws -> retry_later (503, claim released), nothing changed; the redelivery settles', async () => {
    const w = paymentWorld()
    const s = await staffRefund(w, 'pending')
    const events = w.ledger.eventsOf(s.deposit.id).length
    const delivery = w.gateway.settleRefund(s.refA, true)
    w.gateway.failNext('getRefundStatus', 'unavailable')

    expect(await w.deliver(delivery)).toEqual({ status: 503, body: { error: 'retry_later' } })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: s.refA })
    expect(w.ledger.eventsOf(s.deposit.id)).toHaveLength(events)
    expect(w.lines).toContainEqual({
      level: 'warn', event: 'payment.refund_status_unavailable',
      data: { eventId: expect.any(String), depositId: s.deposit.id, refundRef: s.refA, code: 'unavailable' },
    })

    expect((await w.deliver(delivery)).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id).status).toBe('refunded')
  })

  // Replaced in W6d (ruling r3 point 3): the older-attempt case is unreachable under r2; its reachable form is a
  // refund id still open at the provider, which an app-side failure cannot fail, and which settles when it succeeds.
  it('an app-side failure cannot fail an attempt whose refund is open at the provider; its success settles (money back)', async () => {
    const w = paymentWorld()
    const s = await staffRefund(w, 'pending')
    expect(await w.ledger.finishRefund({ depositId: s.deposit.id, attempt: 1, outcome: 'refund_failed', refundRef: null, actor: 'system' })).toBeNull()
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: s.refA })

    expect((await w.deliver(w.gateway.settleRefund(s.refA, true))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundRef: s.refA })
  })

  it('a refund id we never recorded is not looked up at the provider (changes nothing, as before)', async () => {
    const w = paymentWorld()
    const s = await staffRefund(w, 'succeeded')
    // Changed in W6e (review W6cd I-2): the refund call itself now reads the status once; count the webhook's reads only.
    const reads = w.gateway.calls.getRefundStatus
    expect((await w.deliver(snapshot(w, s, 'evt_not_ours', 'rf_not_ours', false))).body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect(row(w, s.deposit.id).status).toBe('refunded')
    expect(w.gateway.calls.getRefundStatus).toBe(reads)
  })
})
