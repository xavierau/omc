// BOOK-014 W6c (W6b Finding A; threat R56, R57, R60): a refund the provider
// first reported succeeded and later reports failed (Stripe test card
// 4000000000005126: refund.updated failed + refund.failed minutes after the
// refund succeeded) moves the deposit refunded -> refund_failed, so staff see
// Retry and the late-payment sweep retries it. Only the refund id recorded on
// the deposit (refund_ref, the F1 rule) can do that: an older attempt's id, an
// id never recorded, or a deposit refunded with no id of ours changes nothing.
import { describe, it, expect } from 'vitest'
import { expireDeposits } from '../expire-deposits'
import { refundDeposit, retryDepositRefund } from '../deposit-decisions'
import { LATE_REFUND_BACKOFF_BASE_MS, redriveStalledRefunds } from '../redrive-stalled-refunds'
import { ACCOUNT_REF, RESTAURANT, paymentWorld } from '@/test-utils/payment-world'
import { PaymentGatewayError } from '@/domain/ports/payment-gateway'

const STAFF = 'staff-user-1'
type World = ReturnType<typeof paymentWorld>

const row = (w: World, id: string) => w.ledger.deposits.get(id)!
const reversed = (w: World) => w.lines.filter((l) => l.event === 'deposit.refund_reversed')

async function started(w: World) {
  const r = await w.book()
  if (r.kind !== 'started') throw new Error(`expected started, got ${r.kind}`)
  return r
}

/** A paid deposit of a cancelled booking that staff refunded; the provider said succeeded. */
async function refundedByStaff(w: World) {
  const s = await started(w)
  await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
  w.ledger.setBookingStatus(s.booking.id, 'cancelled')
  await refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF, reason: 'staff' })
  expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundReason: 'staff', refundAttempts: 1 })
  return { ...s, refundRef: row(w, s.deposit.id).refundRef! }
}

describe('W6c: a refund that fails after it succeeded', () => {
  it('the recorded refund id fails -> refunded becomes refund_failed, warn deposit.refund_reversed, a provider event row', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    w.advance(6 * 60_000)

    const res = await w.deliver(w.gateway.settleRefund(s.refundRef, false))
    expect(res).toEqual({ status: 200, body: { received: true, outcomes: ['refund_settled'] } })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundRef: s.refundRef, refundReason: 'staff', refundAttempts: 1 })
    expect(reversed(w)).toEqual([
      { level: 'warn', event: 'deposit.refund_reversed', data: { depositId: s.deposit.id, refundRef: s.refundRef, attempt: 1 } },
    ])
    expect(w.ledger.eventsOf(s.deposit.id).slice(-2)).toEqual(['refund_succeeded:provider', 'refund_failed:provider'])
  })

  it('a second failed event for the same id (Stripe sends refund.updated and refund.failed) is a duplicate', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    await w.deliver(w.gateway.settleRefund(s.refundRef, false))
    const events = w.ledger.eventsOf(s.deposit.id).length

    const second = await w.deliver(w.gateway.settleRefund(s.refundRef, false))
    expect(second.body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    expect(w.ledger.eventsOf(s.deposit.id)).toHaveLength(events)
    expect(reversed(w)).toHaveLength(1)
  })

  it('a succeeded event for a refunded deposit stays a duplicate', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    expect((await w.deliver(w.gateway.settleRefund(s.refundRef, true))).body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect(row(w, s.deposit.id).status).toBe('refunded')
  })

  it("an older attempt's refund id failing does not undo a later attempt's success", async () => {
    const w = paymentWorld()
    const s = await started(w)
    await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
    w.ledger.setBookingStatus(s.booking.id, 'cancelled')
    w.gateway.refundOutcome = 'failed'
    await refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF, reason: 'staff' })
    const re1 = row(w, s.deposit.id).refundRef!
    w.gateway.refundOutcome = 'succeeded'
    await retryDepositRefund(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF })
    const re2 = row(w, s.deposit.id).refundRef!
    expect(re2).not.toBe(re1)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundAttempts: 2 })
    const events = w.ledger.eventsOf(s.deposit.id).length

    expect((await w.deliver(w.gateway.settleRefund(re1, false))).body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundRef: re2 })
    expect(w.ledger.eventsOf(s.deposit.id)).toHaveLength(events)
    expect(reversed(w)).toEqual([])
  })

  it('a failed event naming an id we never recorded changes nothing', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    const stray = w.gateway.signedEvent({
      id: 'evt_stray_failed', type: 'refund.settled', livemode: false, account: ACCOUNT_REF,
      payment: row(w, s.deposit.id).providerPaymentRef!, refund: 'rf_never', ok: false,
    })
    expect((await w.deliver(stray)).body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundRef: s.refundRef })
    expect(reversed(w)).toEqual([])
  })

  it('a deposit refunded with no refund id of ours (provider dashboard) is not moved by a failed event', async () => {
    const w = paymentWorld()
    const s = await started(w)
    await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
    const paymentRef = row(w, s.deposit.id).providerPaymentRef!
    await w.deliver(w.gateway.refundExternally(paymentRef))
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundReason: 'provider_dashboard', refundRef: null })
    const stray = w.gateway.signedEvent({
      id: 'evt_dashboard_failed', type: 'refund.settled', livemode: false, account: ACCOUNT_REF, payment: paymentRef, refund: 'rf_dashboard', ok: false,
    })
    expect((await w.deliver(stray)).body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect(row(w, s.deposit.id).status).toBe('refunded')
    expect(reversed(w)).toEqual([])
  })
})

describe('W6c ruling r3: delivery order (Stripe sends refund.updated succeeded and refund.failed seconds apart, unordered)', () => {
  it('succeeded then failed -> refund_failed', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    expect((await w.deliver(w.gateway.settleRefund(s.refundRef, true))).body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect((await w.deliver(w.gateway.settleRefund(s.refundRef, false))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
  })

  it('failed then a late succeeded for the same id -> stays refund_failed (a provider failure is terminal)', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    const lateSucceeded = w.gateway.signedEvent({
      id: 'evt_late_succeeded', type: 'refund.settled', livemode: false, account: ACCOUNT_REF,
      payment: row(w, s.deposit.id).providerPaymentRef!, refund: s.refundRef, ok: true,
    })
    expect((await w.deliver(w.gateway.settleRefund(s.refundRef, false))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    const events = w.ledger.eventsOf(s.deposit.id).length

    expect((await w.deliver(lateSucceeded)).body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundRef: s.refundRef })
    expect(w.ledger.eventsOf(s.deposit.id)).toHaveLength(events)
  })

  // Replaced in W6d (ruling r3 point 3): an app-side failure no longer fails an attempt that has a provider refund id,
  // so "refund_failed while its own refund is still open" is unreachable. The r2 equivalent: the provider made the
  // refund but the app heard a refusal (no id): a webhook for that unrecorded id changes nothing, and Retry adopts it.
  it('a refund the provider made but the app never recorded: its succeeded webhook changes nothing; Retry adopts it -> refunded, none created', async () => {
    const w = paymentWorld()
    const s = await started(w)
    await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
    w.ledger.setBookingStatus(s.booking.id, 'cancelled')
    w.gateway.refundOutcome = 'pending'
    const original = w.gateway.refund.bind(w.gateway)
    w.gateway.refund = async (request) => {
      await original(request)
      throw new PaymentGatewayError('rejected', 'test refund rejected')
    }
    await refundDeposit(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF, reason: 'staff' })
    w.gateway.refund = original
    const re1 = [...w.gateway.refunds.keys()][0]
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundRef: null })

    expect((await w.deliver(w.gateway.settleRefund(re1, true))).body).toEqual({ received: true, outcomes: ['duplicate'] })
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    const created = w.gateway.refunds.size
    expect(await retryDepositRefund(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF })).toMatchObject({
      ok: true, deposit: { status: 'refunded', refundRef: re1 },
    })
    expect(w.gateway.refunds.size).toBe(created)
  })

  it('after the flip, Retry with a new id that the provider settles -> refunded', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    await w.deliver(w.gateway.settleRefund(s.refundRef, false))
    w.gateway.refundOutcome = 'pending'
    await retryDepositRefund(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF })
    const re2 = row(w, s.deposit.id).refundRef!
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_pending', refundAttempts: 2 })
    expect((await w.deliver(w.gateway.settleRefund(re2, true))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundRef: re2 })
  })
})

describe('W6c: the deposit that flipped is picked up again (AC-3)', () => {
  it('staff path: the flipped deposit takes Retry (what the deposit refund route calls for refund_failed): a new attempt and key, refunded', async () => {
    const w = paymentWorld()
    const s = await refundedByStaff(w)
    await w.deliver(w.gateway.settleRefund(s.refundRef, false))
    expect(row(w, s.deposit.id).status).toBe('refund_failed')

    const keys: string[] = []
    const original = w.gateway.refund.bind(w.gateway)
    w.gateway.refund = (request) => {
      keys.push(request.idempotencyKey)
      return original(request)
    }
    expect(await retryDepositRefund(w.decisionDeps, { restaurantId: RESTAURANT, bookingId: s.booking.id, actorUserId: STAFF })).toMatchObject({
      ok: true, deposit: { status: 'refunded', refundAttempts: 2 },
    })
    expect(keys).toEqual([`refund:${s.deposit.id}:2`])
    expect(row(w, s.deposit.id).refundRef).not.toBe(s.refundRef)
  })

  it('late payment: the automatic refund succeeds, then fails -> the late-refund sweep retries it after the backoff', async () => {
    const w = paymentWorld()
    const s = await started(w)
    w.gateway.completeSession(s.deposit.providerSessionId!)
    w.advance(31 * 60_000)
    await expireDeposits(w.expireDeps)
    expect((await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))).body).toEqual({ received: true, outcomes: ['late_refunded'] })
    const re1 = row(w, s.deposit.id).refundRef!
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundReason: 'late_payment', refundAttempts: 1 })

    w.advance(6 * 60_000)
    expect((await w.deliver(w.gateway.settleRefund(re1, false))).body).toEqual({ received: true, outcomes: ['refund_settled'] })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundReason: 'late_payment', refundAttempts: 1 })
    expect(reversed(w)).toHaveLength(1)

    w.advance(LATE_REFUND_BACKOFF_BASE_MS)
    expect((await redriveStalledRefunds(w.redriveDeps)).lateRefundsRetried).toBe(1)
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refunded', refundAttempts: 2 })
    expect(w.ledger.eventsOf(s.deposit.id)).toContain('refund_requested:cron')
  })
})
