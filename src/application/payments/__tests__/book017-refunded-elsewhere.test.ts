// BOOK-017 (owner 2026-11-29, option A; threat R68, R70): a deposit refund the
// provider can't make (Stripe: the guest's card is closed) shows why, hides
// Retry, and staff close it with "Refunded another way" once they refunded
// the guest themselves. The failure reason is stored per attempt from the
// provider's READ only (refund retrieve / list), never from a webhook payload
// (R70). Run over the in-memory ledger and the test provider adapter.
import { describe, it, expect } from 'vitest'
import { markDepositRefundedElsewhere, keepDeposit, refundDeposit, retryDepositRefund } from '../deposit-decisions'
import { expireDeposits } from '../expire-deposits'
import { PENDING_REFUND_REREAD_AFTER_MS, redriveStalledRefunds } from '../redrive-stalled-refunds'
import { ACCOUNT_REF, OTHER_RESTAURANT, RESTAURANT, paymentWorld } from '@/test-utils/payment-world'
import { depositRowActions, depositViewOf, DEPOSIT_TRANSITIONS } from '@/domain/entities/booking-deposit'

const STAFF = 'staff-user-17'
type World = ReturnType<typeof paymentWorld>

const row = (w: World, id: string) => w.ledger.deposit(id)!
const refundRefOf = (w: World, id: string) => row(w, id).refundRef!

async function started(w: World) {
  const r = await w.book()
  if (r.kind !== 'started') throw new Error(`expected started, got ${r.kind}`)
  return r
}

/** Paid, booking cancelled, staff Refund -> the provider says succeeded. */
async function refundedByStaff(w: World) {
  const s = await started(w)
  await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
  w.ledger.setBookingStatus(s.booking.id, 'cancelled')
  const res = await refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF, reason: 'staff' })
  expect(res).toMatchObject({ ok: true, deposit: { status: 'refunded' } })
  return s
}

/** 4000000000005126 as Stripe test mode does it: the refund succeeds, then fails (closed card). */
async function closedCardDeposit(w: World) {
  const s = await refundedByStaff(w)
  w.advance(2_000)
  const res = await w.deliver(w.gateway.settleRefund(refundRefOf(w, s.deposit.id), false, 'card_unavailable'))
  expect(res.body).toEqual({ received: true, outcomes: ['refund_settled'] })
  return s
}

const input = (bookingId: string, restaurantId = RESTAURANT) => ({ restaurantId, bookingId, actorUserId: STAFF })

describe('BOOK-017: the failure reason comes from the provider read (R70)', () => {
  it('a refund that fails after it succeeded with a closed card: refund_failed, refundFailure card_unavailable, Retry hidden, Refunded another way offered', async () => {
    const w = paymentWorld()
    const s = await closedCardDeposit(w)
    const d = row(w, s.deposit.id)
    expect(d).toMatchObject({ status: 'refund_failed', refundFailure: 'card_unavailable' })
    const view = depositViewOf(d)
    expect(view.refundFailure).toBe('card_unavailable')
    expect(depositRowActions({ status: 'cancelled', source: 'chat', deposit: view })).toMatchObject({ retry: false, refundedElsewhere: true })
  })

  it("any other failure: refundFailure 'other', Retry and Refunded another way both offered", async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    await w.deliver(w.gateway.settleRefund(refundRefOf(w, s.deposit.id), false, 'other'))
    const view = depositViewOf(row(w, s.deposit.id))
    expect(view).toMatchObject({ status: 'refund_failed', refundFailure: 'other' })
    expect(depositRowActions({ status: 'cancelled', source: 'chat', deposit: view })).toMatchObject({ retry: true, refundedElsewhere: true })
  })

  it('a webhook payload claiming a closed card is ignored: the provider read (other) decides', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    const ref = refundRefOf(w, s.deposit.id)
    // The provider now holds the refund failed for another reason; the event that arrives claims a closed card.
    w.gateway.settleRefund(ref, false, 'other')
    const forged = w.gateway.signedEvent({
      id: 'evt_forged_reason', type: 'refund.settled', livemode: false, account: ACCOUNT_REF, payment: row(w, s.deposit.id).providerPaymentRef!,
      refund: ref, ok: false, failure: 'card_unavailable',
    } as Parameters<typeof w.gateway.signedEvent>[0])
    expect((await w.deliver(forged)).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundFailure: 'other' })
    expect(w.ledger.failureReasonOf(s.deposit.id, 1)).toBe('other')
  })

  it('the refund call path: a create the provider answers failed with a closed card stores card_unavailable from getRefundStatus', async () => {
    const w = paymentWorld()
    const s = await started(w)
    await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
    w.ledger.setBookingStatus(s.booking.id, 'cancelled')
    w.gateway.refundOutcome = 'failed'
    w.gateway.refundFailure = 'card_unavailable'
    const res = await refundDeposit(w.decisionDeps, { ...input(s.booking.id), reason: 'staff' })
    expect(res).toMatchObject({ ok: true, deposit: { status: 'refund_failed' } })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundFailure: 'card_unavailable' })
    expect(w.ledger.failureReasonOf(s.deposit.id, 1)).toBe('card_unavailable')
  })

  it('the sweep re-read path: a pending refund the provider failed with a closed card, no webhook, settles with card_unavailable', async () => {
    const w = paymentWorld()
    const s = await started(w)
    await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
    w.ledger.setBookingStatus(s.booking.id, 'cancelled')
    w.gateway.refundOutcome = 'pending'
    await refundDeposit(w.decisionDeps, { ...input(s.booking.id), reason: 'staff' })
    expect(row(w, s.deposit.id).status).toBe('refund_pending')
    w.gateway.settleRefund(refundRefOf(w, s.deposit.id), false, 'card_unavailable') // its webhook is never delivered
    w.advance(PENDING_REFUND_REREAD_AFTER_MS + 60_000)
    await redriveStalledRefunds(w.redriveDeps)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundFailure: 'card_unavailable' })
  })

  it('a closed card on an older attempt keeps the deposit card_unavailable after a later attempt fails for another reason', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    await w.deliver(w.gateway.settleRefund(refundRefOf(w, s.deposit.id), false, 'other'))
    w.gateway.refundOutcome = 'failed'
    w.gateway.refundFailure = 'card_unavailable'
    await retryDepositRefund(w.decisionDeps, input(s.booking.id))
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundAttempts: 2, refundFailure: 'card_unavailable' })
    expect([w.ledger.failureReasonOf(s.deposit.id, 1), w.ledger.failureReasonOf(s.deposit.id, 2)]).toEqual(['other', 'card_unavailable'])
  })

  it('a deposit that never failed has no refundFailure', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    expect(depositViewOf(row(w, s.deposit.id)).refundFailure).toBeNull()
  })
})

describe('BOOK-017: markDepositRefundedElsewhere (R68)', () => {
  it('refund_failed -> refunded_elsewhere, one event naming the staff user, no provider call, no diner message', async () => {
    const w = paymentWorld()
    const s = await closedCardDeposit(w)
    const calls = { ...w.gateway.calls }
    const before = w.ledger.eventsOf(s.deposit.id)

    const res = await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))
    expect(res).toMatchObject({ ok: true, deposit: { status: 'refunded_elsewhere', refundFailure: 'card_unavailable' } })
    expect(row(w, s.deposit.id).status).toBe('refunded_elsewhere')
    expect(w.ledger.eventsOf(s.deposit.id)).toEqual([...before, 'refunded_elsewhere:user'])
    expect(w.ledger.events.at(-1)).toMatchObject({ depositId: s.deposit.id, type: 'refunded_elsewhere', actor: 'user', userId: STAFF })
    expect(w.gateway.calls).toEqual(calls)
    expect(depositRowActions({ status: 'cancelled', source: 'chat', deposit: depositViewOf(row(w, s.deposit.id)) })).toMatchObject({
      retry: false, refundedElsewhere: false, refund: false, keep: false,
    })
  })

  it("another restaurant's booking -> not_found, nothing changes", async () => {
    const w = paymentWorld()
    const s = await closedCardDeposit(w)
    const events = w.ledger.events.length
    expect(await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id, OTHER_RESTAURANT))).toEqual({ ok: false, reason: 'not_found' })
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    expect(w.ledger.events).toHaveLength(events)
  })

  it('a second press -> conflict refunded_elsewhere, one event only', async () => {
    const w = paymentWorld()
    const s = await closedCardDeposit(w)
    const [a, b] = await Promise.all([
      markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id)),
      markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id)),
    ])
    expect([a, b].filter((r) => r.ok)).toHaveLength(1)
    expect([a, b].find((r) => !r.ok)).toEqual({ ok: false, reason: 'conflict', status: 'refunded_elsewhere' })
    expect(w.ledger.eventsOf(s.deposit.id).filter((e) => e === 'refunded_elsewhere:user')).toHaveLength(1)
    expect(await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))).toEqual({ ok: false, reason: 'conflict', status: 'refunded_elsewhere' })
  })

  it('paid, refund_pending, refunded and kept -> conflict with the status it is in, nothing changes', async () => {
    const w = paymentWorld()
    const paid = await started(w)
    await w.deliver(w.gateway.completeSession(paid.deposit.providerSessionId!))

    const pending = await started(w)
    await w.deliver(w.gateway.completeSession(pending.deposit.providerSessionId!))
    w.ledger.setBookingStatus(pending.booking.id, 'cancelled')
    w.gateway.refundOutcome = 'pending'
    await refundDeposit(w.decisionDeps, { ...input(pending.booking.id), reason: 'staff' })
    w.gateway.refundOutcome = 'succeeded'

    const refunded = await refundedByStaff(w)

    const kept = await started(w)
    await w.deliver(w.gateway.completeSession(kept.deposit.providerSessionId!))
    w.ledger.setBookingStatus(kept.booking.id, 'no_show')
    await keepDeposit(w.decisionDeps, input(kept.booking.id))

    for (const [s, status] of [[paid, 'paid'], [pending, 'refund_pending'], [refunded, 'refunded'], [kept, 'kept']] as const) {
      const events = w.ledger.eventsOf(s.deposit.id)
      expect(await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))).toEqual({ ok: false, reason: 'conflict', status })
      expect(row(w, s.deposit.id).status).toBe(status)
      expect(w.ledger.eventsOf(s.deposit.id)).toEqual(events)
    }
  })

  it('a late-payment refund that failed is not staff\'s to close (the sweep re-drives it): conflict, and no button offered', async () => {
    const w = paymentWorld()
    const s = await started(w)
    w.gateway.completeSession(s.deposit.providerSessionId!) // paid at the provider; the event arrives after the lapse
    w.advance(31 * 60_000)
    await expireDeposits(w.expireDeps)
    w.gateway.refundOutcome = 'failed'
    await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundReason: 'late_payment' })
    expect(await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))).toEqual({ ok: false, reason: 'conflict', status: 'refund_failed' })
    expect(depositRowActions({ status: 'lapsed', source: 'chat', deposit: depositViewOf(row(w, s.deposit.id)) }).refundedElsewhere).toBe(false)
  })

  it('the domain: refunded_elsewhere is terminal and reached only from refund_failed', () => {
    expect(DEPOSIT_TRANSITIONS.refunded_elsewhere).toEqual([])
    const into = Object.entries(DEPOSIT_TRANSITIONS).filter(([, to]) => to.includes('refunded_elsewhere')).map(([from]) => from)
    expect(into).toEqual(['refund_failed'])
  })
})
