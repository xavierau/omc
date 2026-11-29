// BOOK-014 W6e: the W6c+W6d refund review findings
// (reviews/2026-11-29-book-014-w6cd-refund-review). Owner rules: a refund that
// may still come back has a recorded state updated from the provider; never
// send a duplicate refund; a refund the provider failed never counts as
// refunded; staff must see a refund that failed.
import { describe, it, expect } from 'vitest'
import type { RefundRequest, RefundResult } from '@/domain/ports/payment-gateway'
import { PaymentGatewayError } from '@/domain/ports/payment-gateway'
import { money } from '@/domain/value-objects/money'
import { refundDeposit, retryDepositRefund } from '../deposit-decisions'
import { STALLED_REFUND_AFTER_MS, redriveStalledRefunds } from '../redrive-stalled-refunds'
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

/**
 * Every refunds.create the app makes, by idempotency key. `lose.next` makes the provider create the
 * refund but the answer never arrive; `answer` rewrites the status the call answers with.
 */
function calls(w: World, opts: { lose?: PaymentGatewayError | null; answer?: RefundResult['status'] } = {}) {
  const keys: string[] = []
  const lose = { next: opts.lose ?? null }
  const original = w.gateway.refund.bind(w.gateway)
  w.gateway.refund = async (request: RefundRequest) => {
    keys.push(request.idempotencyKey)
    const result = await original(request)
    const err = lose.next
    lose.next = null
    if (err) throw err
    if (opts.answer && result.refundRef) return { refundRef: result.refundRef, status: opts.answer } as RefundResult
    return result
  }
  return { keys, lose }
}

const refund = (w: World, bookingId: string) =>
  refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId, actorUserId: STAFF, reason: 'staff' })
const retry = (w: World, bookingId: string) => retryDepositRefund(w.decisionDeps, { restaurantId: RESTAURANT, bookingId, actorUserId: STAFF })

describe('I-1: a definitive listRefunds refusal is a failed refund staff can see; only "unavailable" is unknown', () => {
  it('listRefunds rejected (e.g. the account was disconnected) -> refund_failed, nothing created, not swept again', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    const c = calls(w)
    w.gateway.failNext('listRefunds', 'rejected')
    await refund(w, s.booking.id)
    expect(c.keys).toEqual([])
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundAttempts: 1, refundRef: null })
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('failed')
    expect(w.lines).toContainEqual({ level: 'warn', event: 'deposit.refund_failed', data: { depositId: s.deposit.id, attempt: 1, code: 'rejected' } })

    w.advance(STALLED_REFUND_AFTER_MS + 60_000)
    expect(await redriveStalledRefunds(w.redriveDeps)).toEqual({ refundsRedriven: 0, lateRefundsRetried: 0 })
    expect(c.keys).toEqual([])
  })

  it('listRefunds not_found -> refund_failed; staff Retry lists again before it creates', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    const c = calls(w)
    w.gateway.failNext('listRefunds', 'not_found')
    await refund(w, s.booking.id)
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    const listed = w.gateway.calls.listRefunds
    expect(await retry(w, s.booking.id)).toMatchObject({ ok: true, deposit: { status: 'refunded', refundAttempts: 2 } })
    expect(w.gateway.calls.listRefunds).toBe(listed + 1)
    expect(c.keys).toEqual([`refund:${s.deposit.id}:2`])
  })

  it('listRefunds unavailable -> unknown: refund_pending, nothing created, the re-drive refunds it', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    const c = calls(w)
    w.gateway.failNext('listRefunds', 'unavailable')
    await refund(w, s.booking.id)
    expect(c.keys).toEqual([])
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: null })
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('unknown')
    w.advance(STALLED_REFUND_AFTER_MS + 60_000)
    await redriveStalledRefunds(w.redriveDeps)
    expect(row(w, s.deposit.id).status).toBe('refunded')
  })
})

describe('I-2: a refund call answer is never trusted for its status', () => {
  it('a timeout hides R1 (succeeded), R1 then fails, the re-drive lists [R1 failed] and the same-key create replays "succeeded" -> NOT refunded: refund_failed, R1 recorded failed', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    const c = calls(w, { lose: new PaymentGatewayError('unavailable', 'test refund timeout') })
    await refund(w, s.booking.id)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: null })
    const r1 = [...w.gateway.refunds.keys()][0]
    expect(w.gateway.refunds.get(r1)!.status).toBe('succeeded')

    // R1 fails at the bank; its webhook names an id we never recorded: retry later.
    const early = await w.deliver(w.gateway.settleRefund(r1, false))
    expect(early.status).toBe(503)

    w.advance(STALLED_REFUND_AFTER_MS + 60_000)
    await redriveStalledRefunds(w.redriveDeps)
    // The provider replays its original answer for the key (as Stripe does): succeeded.
    expect(c.keys).toEqual([`refund:${s.deposit.id}:1`, `refund:${s.deposit.id}:1`])
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    expect(attemptRef(w, s.deposit.id, 1)).toBe(r1)
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('failed')
    expect(w.ledger.eventsOf(s.deposit.id)).not.toContain('refund_succeeded:provider')
    expect(w.ledger.eventsOf(s.deposit.id).at(-1)).toBe('refund_failed:provider')
  })

  it('the call answers succeeded but the provider says pending now -> refund_pending with the id recorded; its webhook settles it', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundOutcome = 'pending'
    calls(w, { answer: 'succeeded' })
    await refund(w, s.booking.id)
    const r = [...w.gateway.refunds.keys()][0]
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: r })
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('pending')
    expect(w.gateway.calls.getRefundStatus).toBeGreaterThan(0)
    await w.deliver(w.gateway.settleRefund(r, true))
    expect(row(w, s.deposit.id).status).toBe('refunded')
  })

  it('the call answers pending but the provider says succeeded now -> refunded', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    calls(w, { answer: 'pending' })
    await refund(w, s.booking.id)
    expect(row(w, s.deposit.id).status).toBe('refunded')
  })

  it('the call answers succeeded but the provider says failed now -> refund_failed', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundOutcome = 'failed'
    calls(w, { answer: 'succeeded' })
    await refund(w, s.booking.id)
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('failed')
  })

  it('getRefundStatus unavailable after the call -> the id is recorded, the attempt pending, the deposit refund_pending for the webhook', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.failNext('getRefundStatus', 'unavailable')
    await refund(w, s.booking.id)
    const r = [...w.gateway.refunds.keys()][0]
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundRef: r })
    expect(attemptRef(w, s.deposit.id, 1)).toBe(r)
    expect(attemptStatus(w, s.deposit.id, 1)).toBe('pending')
    await w.deliver(w.gateway.settleRefund(r, true))
    expect(row(w, s.deposit.id).status).toBe('refunded')
  })
})

describe('I-3: a partial refund made outside the app is never adopted as the full refund', () => {
  it('HK$100 of HK$400 refunded in the dashboard, then staff Refund -> no create, a warn line, refund_failed', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    await w.deliver(w.gateway.refundExternally(s.paymentRef, { amountMinor: 10000 }))
    expect(row(w, s.deposit.id).status).toBe('paid')
    const c = calls(w)
    await refund(w, s.booking.id)
    expect(c.keys).toEqual([])
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundAttempts: 1 })
    expect(w.ledger.eventsOf(s.deposit.id)).not.toContain('refund_succeeded:provider')
    expect(w.lines).toContainEqual({ level: 'warn', event: 'deposit.partial_refund_outside_app', data: { depositId: s.deposit.id, refundedMinor: 10000, refunds: 1 } }) // W6f: + refunds count
  })

  it('a pending partial refund in the dashboard -> no create, refund_failed', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundExternally(s.paymentRef, { amountMinor: 25000, status: 'pending' })
    const c = calls(w)
    await refund(w, s.booking.id)
    expect(c.keys).toEqual([])
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
  })

  it('a failed full refund does not count: failed full + succeeded partial -> no create, refund_failed', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundExternally(s.paymentRef, { status: 'failed' })
    w.gateway.refundExternally(s.paymentRef, { amountMinor: 30000 })
    const c = calls(w)
    await refund(w, s.booking.id)
    expect(c.keys).toEqual([])
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    expect(w.lines).toContainEqual({ level: 'warn', event: 'deposit.partial_refund_outside_app', data: { depositId: s.deposit.id, refundedMinor: 30000, refunds: 1 } }) // W6f: + refunds count
  })

  it('a full refund in the dashboard (its event not seen yet) -> adopted: refunded, no create', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundExternally(s.paymentRef)
    const c = calls(w)
    await refund(w, s.booking.id)
    expect(c.keys).toEqual([])
    expect(row(w, s.deposit.id).status).toBe('refunded')
  })

  // W6f (re-review I-4, team-lead ruling): replaces W6e "two partial refunds that add up -> adopted".
  // A total split over several refunds would be adopted with one recorded, so a failed part went unseen.
  it('two partial refunds that add up to the deposit -> NOT adopted: no create, a warn line, refund_failed', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundExternally(s.paymentRef, { amountMinor: 15000 })
    w.gateway.refundExternally(s.paymentRef, { amountMinor: 25000 })
    const c = calls(w)
    await refund(w, s.booking.id)
    expect(c.keys).toEqual([])
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    expect(w.lines).toContainEqual({ level: 'warn', event: 'deposit.partial_refund_outside_app', data: { depositId: s.deposit.id, refundedMinor: 40000, refunds: 2 } })
  })

  it('the store refuses to adopt a partial total (mirrors 097), or one in another currency', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    const begun = await w.ledger.beginRefund({
      depositId: s.deposit.id, restaurantId: RESTAURANT, from: 'paid', reason: 'staff', bookingStatuses: ['cancelled'],
      actor: { kind: 'user', userId: STAFF }, at: w.now(),
    })
    expect(begun?.status).toBe('refund_pending')
    await expect(
      w.ledger.adoptProviderRefunds({ depositId: s.deposit.id, attempt: 1, refunds: [{ refundRef: 'rf_x', status: 'succeeded', amount: money(10000, 'HKD'), failure: null }] })
    ).rejects.toThrow(/partial/)
    await expect(
      w.ledger.adoptProviderRefunds({ depositId: s.deposit.id, attempt: 1, refunds: [{ refundRef: 'rf_y', status: 'succeeded', amount: money(40000, 'USD'), failure: null }] })
    ).rejects.toThrow(/partial/)
    expect(row(w, s.deposit.id).status).toBe('refund_pending')
    expect(attemptRef(w, s.deposit.id, 1)).toBeNull()
  })
})
