// BOOK-017 R1 (review of PR #245, reviews/2026-11-30-book-017-code-review):
// - F1/F5: a refund settled as failed from a provider read writes its reason in
//   the same transaction as the move, and the deposit returned is the row after.
// - F4: the note for EARLIER failed refunds seen in the listing is best effort:
//   it never blocks the refund call or fails the staff answer.
// - F2: the late-refund sweep never retries a deposit whose card is closed.
// - F6: refundFailure only while refund_failed.
// - F8: the server refuses Retry on a closed card (no attempt, no provider call).
// Run over the in-memory ledger (it mirrors 098) and the test provider adapter.
import { describe, it, expect } from 'vitest'
import { markDepositRefundedElsewhere, refundDeposit, retryDepositRefund } from '../deposit-decisions'
import { expireDeposits } from '../expire-deposits'
import { PENDING_REFUND_REREAD_AFTER_MS, redriveStalledRefunds } from '../redrive-stalled-refunds'
import { RESTAURANT, paymentWorld } from '@/test-utils/payment-world'
import { refundFailureOf } from '@/domain/entities/booking-deposit'

const STAFF = 'staff-user-17'
type World = ReturnType<typeof paymentWorld>

const row = (w: World, id: string) => w.ledger.deposit(id)!
const refundRefOf = (w: World, id: string) => row(w, id).refundRef!
const input = (bookingId: string) => ({ restaurantId: RESTAURANT, bookingId, actorUserId: STAFF })
const linesOf = (w: World, event: string) => w.lines.filter((l) => l.event === event)

async function started(w: World) {
  const r = await w.book()
  if (r.kind !== 'started') throw new Error(`expected started, got ${r.kind}`)
  return r
}

/** Paid, booking cancelled. */
async function paidCancelled(w: World) {
  const s = await started(w)
  await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
  w.ledger.setBookingStatus(s.booking.id, 'cancelled')
  return s
}

/** Paid, booking cancelled, staff Refund -> the provider says succeeded. */
async function refundedByStaff(w: World) {
  const s = await paidCancelled(w)
  const res = await refundDeposit(w.decisionDeps, { ...input(s.booking.id), reason: 'staff' })
  expect(res).toMatchObject({ ok: true, deposit: { status: 'refunded' } })
  return s
}

/** The refund succeeded, then the provider failed it (closed card) and its webhook settled it. */
async function closedCardDeposit(w: World) {
  const s = await refundedByStaff(w)
  w.advance(2_000)
  const res = await w.deliver(w.gateway.settleRefund(refundRefOf(w, s.deposit.id), false, 'card_unavailable'))
  expect(res.body).toEqual({ received: true, outcomes: ['refund_settled'] })
  return s
}

/** A late payment (the hold lapsed first) whose automatic refund the provider answers failed with `failure`. */
async function lateRefundFailed(w: World, failure: 'card_unavailable' | 'other') {
  const s = await started(w)
  w.gateway.completeSession(s.deposit.providerSessionId!) // paid at the provider; the event arrives after the lapse
  w.advance(31 * 60_000)
  await expireDeposits(w.expireDeps)
  w.gateway.refundOutcome = 'failed'
  w.gateway.refundFailure = failure
  await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
  expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundReason: 'late_payment', refundAttempts: 1 })
  return s
}

describe('F1/F5: the failed settle and its reason are one write; the returned deposit is the row after', () => {
  it('webhook settle: a note RPC that would fail can no longer leave refund_failed without its closed-card reason', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    w.advance(2_000)
    w.ledger.failNext = 'noteRefundFailure'
    const res = await w.deliver(w.gateway.settleRefund(refundRefOf(w, s.deposit.id), false, 'card_unavailable'))
    w.ledger.failNext = null
    expect(res.body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundFailure: 'card_unavailable' })
    expect(w.ledger.failureReasonOf(s.deposit.id, 1)).toBe('card_unavailable')
  })

  it('webhook settle: a database error on the settle changes neither the status nor the reason (the provider redelivers)', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    w.advance(2_000)
    w.ledger.failNext = 'finishRefund'
    const ref = refundRefOf(w, s.deposit.id)
    await w.deliver(w.gateway.settleRefund(ref, false, 'card_unavailable'))
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundFailure: null })
    expect(w.ledger.failureReasonOf(s.deposit.id, 1)).toBeNull()
  })

  it('sweep re-read: a note RPC that would fail can no longer leave refund_failed without its reason', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundOutcome = 'pending'
    await refundDeposit(w.decisionDeps, { ...input(s.booking.id), reason: 'staff' })
    w.gateway.settleRefund(refundRefOf(w, s.deposit.id), false, 'card_unavailable') // its webhook is never delivered
    w.advance(PENDING_REFUND_REREAD_AFTER_MS + 60_000)
    w.ledger.failNext = 'noteRefundFailure'
    await redriveStalledRefunds(w.redriveDeps)
    w.ledger.failNext = null
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundFailure: 'card_unavailable' })
  })

  it('create path: the deposit the staff answer returns already says card_unavailable (F5)', async () => {
    const w = paymentWorld()
    const s = await paidCancelled(w)
    w.gateway.refundOutcome = 'failed'
    w.gateway.refundFailure = 'card_unavailable'
    const res = await refundDeposit(w.decisionDeps, { ...input(s.booking.id), reason: 'staff' })
    expect(res).toMatchObject({ ok: true, deposit: { status: 'refund_failed', refundFailure: 'card_unavailable' } })
  })
})

describe('F4: the note for earlier failed refunds in the listing is best effort', () => {
  it('a note error before the create: the provider refund is still called and the attempt proceeds; a warn line', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    await w.deliver(w.gateway.settleRefund(refundRefOf(w, s.deposit.id), false, 'other'))
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    const refundCalls = w.gateway.calls.refund
    w.ledger.failNext = 'noteRefundFailure'
    const res = await retryDepositRefund(w.decisionDeps, input(s.booking.id))
    w.ledger.failNext = null
    expect(w.gateway.calls.refund).toBe(refundCalls + 1)
    expect(res).toMatchObject({ ok: true, deposit: { status: 'refunded', refundAttempts: 2 } })
    expect(linesOf(w, 'deposit.refund_failure_note_failed')).toEqual([
      expect.objectContaining({ level: 'warn', data: expect.objectContaining({ depositId: s.deposit.id }) }),
    ])
  })

  it('a note error after an adopt: the adopted state stands and the staff answer is not an error; a warn line', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    await w.deliver(w.gateway.settleRefund(refundRefOf(w, s.deposit.id), false, 'other'))
    w.gateway.refundExternally(row(w, s.deposit.id).providerPaymentRef!, { status: 'pending' })
    const refundCalls = w.gateway.calls.refund
    w.ledger.failNext = 'noteRefundFailure'
    const res = await retryDepositRefund(w.decisionDeps, input(s.booking.id))
    w.ledger.failNext = null
    expect(w.gateway.calls.refund).toBe(refundCalls)
    expect(res).toEqual({ ok: false, reason: 'conflict', status: 'refund_pending' })
    expect(linesOf(w, 'deposit.refund_failure_note_failed')).toHaveLength(1)
  })
})

describe('F2: the late-refund sweep skips a deposit whose card is closed', () => {
  it('card_unavailable: never claimed again, no provider call, one warn line deposit.late_refund_card_unavailable', async () => {
    const w = paymentWorld()
    const s = await lateRefundFailed(w, 'card_unavailable')
    expect(row(w, s.deposit.id).refundFailure).toBe('card_unavailable')
    const refundCalls = w.gateway.calls.refund
    for (const wait of [16, 61, 241]) {
      w.advance(wait * 60_000)
      expect(await redriveStalledRefunds(w.redriveDeps)).toMatchObject({ lateRefundsRetried: 0 })
    }
    expect(w.gateway.calls.refund).toBe(refundCalls)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundAttempts: 1 })
    expect(linesOf(w, 'deposit.late_refund_card_unavailable')).toEqual([
      { level: 'warn', event: 'deposit.late_refund_card_unavailable', data: expect.objectContaining({ depositId: s.deposit.id }) },
    ])
  })

  it("any other failure: still retried as a new attempt (unchanged)", async () => {
    const w = paymentWorld()
    const s = await lateRefundFailed(w, 'other')
    w.advance(16 * 60_000)
    expect(await redriveStalledRefunds(w.redriveDeps)).toMatchObject({ lateRefundsRetried: 1 })
    expect(row(w, s.deposit.id).refundAttempts).toBe(2)
    expect(linesOf(w, 'deposit.late_refund_card_unavailable')).toHaveLength(0)
  })
})

describe('F6: refundFailure only while refund_failed', () => {
  it.each([
    ['refund_failed', true, 'card_unavailable'],
    ['refund_failed', false, 'other'],
    ['refunded_elsewhere', true, null],
    ['refunded', true, null],
    ['refund_pending', true, null],
    ['paid', false, null],
  ] as const)('%s, card flag %s -> %s', (status, flag, expected) => {
    expect(refundFailureOf(status, flag)).toBe(expected)
  })

  it('a closed-card deposit closed as refunded another way reads refundFailure null', async () => {
    const w = paymentWorld()
    const s = await closedCardDeposit(w)
    const res = await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))
    expect(res).toMatchObject({ ok: true, deposit: { status: 'refunded_elsewhere', refundFailure: null } })
  })
})

describe('F8: the server refuses Retry on a closed card', () => {
  it('conflict with the current status; no new attempt, no event, no provider call', async () => {
    const w = paymentWorld()
    const s = await closedCardDeposit(w)
    const calls = { ...w.gateway.calls }
    const events = w.ledger.eventsOf(s.deposit.id)
    expect(await retryDepositRefund(w.decisionDeps, input(s.booking.id))).toEqual({ ok: false, reason: 'conflict', status: 'refund_failed' })
    expect(w.gateway.calls).toEqual(calls)
    expect(w.ledger.eventsOf(s.deposit.id)).toEqual(events)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundAttempts: 1, refundFailure: 'card_unavailable' })
  })

  it("any other failure: Retry still starts a new attempt", async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    await w.deliver(w.gateway.settleRefund(refundRefOf(w, s.deposit.id), false, 'other'))
    expect(await retryDepositRefund(w.decisionDeps, input(s.booking.id))).toMatchObject({ ok: true, deposit: { refundAttempts: 2 } })
  })
})
