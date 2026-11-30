// BOOK-014 W6f: the W6e re-review findings (reviews/2026-11-29-book-014-w6e-rereview).
// I-4: a refund made outside the app is adopted only when ONE non-failed provider refund covers
// the whole deposit; a total split over several refunds is a partial refund outside the app.
// F2: a refund attempt that is pending with a recorded id is read back from the provider by the
// stalled sweep after 15 minutes, so it settles even if its webhook never arrives. Owner rule: a
// refund that may still come back has a recorded state updated from the provider.
import { describe, it, expect } from 'vitest'
import type { RefundRequest } from '@/domain/ports/payment-gateway'
import { money } from '@/domain/value-objects/money'
import { refundDeposit } from '../deposit-decisions'
import { PENDING_REFUND_REREAD_AFTER_MS, redriveStalledRefunds } from '../redrive-stalled-refunds'
import { RESTAURANT, paymentWorld } from '@/test-utils/payment-world'

const STAFF = 'staff-user-1'
type World = ReturnType<typeof paymentWorld>

const row = (w: World, id: string) => w.ledger.deposits.get(id)!
const attemptRef = (w: World, id: string, attempt: number) => w.ledger.refundAttempts.get(id)?.get(attempt) ?? null
const attemptStatus = (w: World, id: string, attempt: number) => w.ledger.attemptStatus.get(`${id}:${attempt}`) ?? 'unknown'

async function paidCancelled(w: World) {
  const r = await w.book()
  if (r.kind !== 'started') throw new Error(`expected started, got ${r.kind}`)
  await w.deliver(w.gateway.completeSession(r.deposit.providerSessionId!))
  w.ledger.setBookingStatus(r.booking.id, 'cancelled')
  const paymentRef = row(w, r.deposit.id).providerPaymentRef!
  return { ...r, paymentRef }
}

/** Every refunds.create the app makes, by idempotency key. */
function creates(w: World) {
  const keys: string[] = []
  const original = w.gateway.refund.bind(w.gateway)
  w.gateway.refund = async (request: RefundRequest) => {
    keys.push(request.idempotencyKey)
    return original(request)
  }
  return keys
}

const refund = (w: World, bookingId: string) =>
  refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId, actorUserId: STAFF, reason: 'staff' })

describe('I-4: only one non-failed provider refund covering the whole deposit is adopted', () => {
  it('two succeeded partial refunds in the dashboard that add up to the deposit -> no create, a warn line, refund_failed', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundExternally(s.paymentRef, { amountMinor: 25000 })
    w.gateway.refundExternally(s.paymentRef, { amountMinor: 15000 })
    const keys = creates(w)
    await refund(w, s.booking.id)
    expect(keys).toEqual([])
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundAttempts: 1 })
    expect(attemptRef(w, s.deposit.id, 1)).toBeNull()
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('failed')
    expect(w.ledger.eventsOf(s.deposit.id)).not.toContain('refund_succeeded:provider')
    expect(w.lines).toContainEqual({
      level: 'warn', event: 'deposit.partial_refund_outside_app', data: { depositId: s.deposit.id, refundedMinor: 40000, refunds: 2 },
    })
    expect(w.lines).toContainEqual({
      level: 'warn', event: 'deposit.refund_failed', data: { depositId: s.deposit.id, attempt: 1, code: 'partial_refund_outside_app' },
    })
  })

  it('a succeeded part and a pending part that add up -> no create, refund_failed (the pending part is never adopted)', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundExternally(s.paymentRef, { amountMinor: 25000 })
    w.gateway.refundExternally(s.paymentRef, { amountMinor: 15000, status: 'pending' })
    const keys = creates(w)
    await refund(w, s.booking.id)
    expect(keys).toEqual([])
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    expect(w.lines).toContainEqual({
      level: 'warn', event: 'deposit.partial_refund_outside_app', data: { depositId: s.deposit.id, refundedMinor: 40000, refunds: 2 },
    })
  })

  it('one full refund next to a failed partial one -> adopted: refunded, no create, the full one recorded', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundExternally(s.paymentRef, { amountMinor: 10000, status: 'failed' })
    w.gateway.refundExternally(s.paymentRef)
    const full = [...w.gateway.refunds.values()].find((r) => r.status === 'succeeded')!.id
    const keys = creates(w)
    await refund(w, s.booking.id)
    expect(keys).toEqual([])
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundRef: full })
    expect(attemptRef(w, s.deposit.id, 1)).toBe(full)
  })

  it('one pending full refund -> adopted: refund_pending with its id, and its webhook settles it', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundExternally(s.paymentRef, { status: 'pending' })
    const full = [...w.gateway.refunds.keys()][0]
    const keys = creates(w)
    await refund(w, s.booking.id)
    expect(keys).toEqual([])
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: full })
    await w.deliver(w.gateway.settleRefund(full, true))
    expect(row(w, s.deposit.id).status).toBe('refunded')
  })

  it('the store refuses to adopt a total split over two refunds (mirrors 097) and changes nothing', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    const begun = await w.ledger.beginRefund({
      depositId: s.deposit.id, restaurantId: RESTAURANT, from: 'paid', reason: 'staff', bookingStatuses: ['cancelled'],
      actor: { kind: 'user', userId: STAFF }, at: w.now(),
    })
    expect(begun?.status).toBe('refund_pending')
    await expect(
      w.ledger.adoptProviderRefunds({
        depositId: s.deposit.id,
        attempt: 1,
        refunds: [
          { refundRef: 'rf_a', status: 'succeeded', amount: money(25000, 'HKD'), failure: null },
          { refundRef: 'rf_b', status: 'pending', amount: money(15000, 'HKD'), failure: null },
        ],
      })
    ).rejects.toThrow(/partial/)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: null })
    expect(attemptRef(w, s.deposit.id, 1)).toBeNull()
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('unknown')
  })
})

describe('F2: a pending refund with a recorded id is read back from the provider by the sweep', () => {
  /** Staff Refund; the provider answers pending, so the attempt is pending with its id recorded. */
  async function pendingWithRef(w: World) {
    const s = await paidCancelled(w)
    w.gateway.refundOutcome = 'pending'
    await refund(w, s.booking.id)
    const ref = [...w.gateway.refunds.keys()][0]
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: ref })
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('pending')
    return { ...s, ref }
  }

  it('older than 15 min, its webhook never came, the provider says succeeded -> the sweep settles it refunded (actor provider), no create', async () => {
    const w = paymentWorld()
    const s = await pendingWithRef(w)
    w.gateway.settleRefund(s.ref, true) // the provider settles it; the webhook is never delivered
    const keys = creates(w)
    w.advance(PENDING_REFUND_REREAD_AFTER_MS + 60_000)
    await redriveStalledRefunds(w.redriveDeps)
    expect(keys).toEqual([])
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundRef: s.ref })
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('succeeded')
    expect(w.ledger.eventsOf(s.deposit.id).at(-1)).toBe('refund_succeeded:provider')
  })

  it('older than 15 min, the provider says failed -> the sweep settles it refund_failed, no create', async () => {
    const w = paymentWorld()
    const s = await pendingWithRef(w)
    w.gateway.settleRefund(s.ref, false)
    const keys = creates(w)
    w.advance(PENDING_REFUND_REREAD_AFTER_MS + 60_000)
    await redriveStalledRefunds(w.redriveDeps)
    expect(keys).toEqual([])
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('failed')
    expect(w.ledger.eventsOf(s.deposit.id).at(-1)).toBe('refund_failed:provider')
  })

  it('younger than 15 min -> untouched: the provider is not asked', async () => {
    const w = paymentWorld()
    const s = await pendingWithRef(w)
    w.gateway.settleRefund(s.ref, true)
    const reads = w.gateway.calls.getRefundStatus
    w.advance(PENDING_REFUND_REREAD_AFTER_MS - 60_000)
    await redriveStalledRefunds(w.redriveDeps)
    expect(w.gateway.calls.getRefundStatus).toBe(reads)
    expect(row(w, s.deposit.id).status).toBe('refund_pending')
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('pending')
  })

  it('the status read is unavailable -> unchanged; the next run settles it', async () => {
    const w = paymentWorld()
    const s = await pendingWithRef(w)
    w.gateway.settleRefund(s.ref, true)
    const keys = creates(w)
    w.advance(PENDING_REFUND_REREAD_AFTER_MS + 60_000)
    w.gateway.failNext('getRefundStatus', 'unavailable')
    await redriveStalledRefunds(w.redriveDeps)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: s.ref })
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('pending')
    expect(w.lines).toContainEqual(expect.objectContaining({ level: 'warn', event: 'deposit.pending_refund_status_unknown' }))
    await redriveStalledRefunds(w.redriveDeps)
    expect(row(w, s.deposit.id).status).toBe('refunded')
    expect(keys).toEqual([])
  })

  it('still pending at the provider -> unchanged, nothing created', async () => {
    const w = paymentWorld()
    const s = await pendingWithRef(w)
    const keys = creates(w)
    const reads = w.gateway.calls.getRefundStatus
    w.advance(PENDING_REFUND_REREAD_AFTER_MS + 60_000)
    await redriveStalledRefunds(w.redriveDeps)
    expect(w.gateway.calls.getRefundStatus).toBe(reads + 1)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: s.ref })
    expect(keys).toEqual([])
  })

  it('a webhook that settled it first -> the sweep finds nothing to read', async () => {
    const w = paymentWorld()
    const s = await pendingWithRef(w)
    await w.deliver(w.gateway.settleRefund(s.ref, true))
    expect(row(w, s.deposit.id).status).toBe('refunded')
    const reads = w.gateway.calls.getRefundStatus
    w.advance(PENDING_REFUND_REREAD_AFTER_MS + 60_000)
    await redriveStalledRefunds(w.redriveDeps)
    expect(w.gateway.calls.getRefundStatus).toBe(reads)
    expect(w.ledger.eventsOf(s.deposit.id).filter((e) => e === 'refund_succeeded:provider')).toHaveLength(1)
  })
})
