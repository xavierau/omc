// BOOK-018 (spec AC-1..AC-4; threat R67-R69 on the new entry point): a late
// payment (the hold lapsed first) whose automatic refund failed on a closed
// card is listed for staff and closed with BOOK-017's "Refunded another way".
// Run over the in-memory ledger (it mirrors 098 + 101) and the test provider adapter.
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { listHandRefunds, markDepositRefundedElsewhere, refundDeposit } from '../deposit-decisions'
import { expireDeposits } from '../expire-deposits'
import { LATE_REFUND_BACKOFF_BASE_MS, LATE_REFUND_BACKOFF_FACTOR, LATE_REFUND_MAX_ATTEMPTS, redriveStalledRefunds } from '../redrive-stalled-refunds'
import { OTHER_RESTAURANT, RESTAURANT, paymentWorld } from '@/test-utils/payment-world'

const STAFF = 'staff-user-18'
type World = ReturnType<typeof paymentWorld>

const row = (w: World, id: string) => w.ledger.deposit(id)!
const input = (bookingId: string, restaurantId = RESTAURANT) => ({ restaurantId, bookingId, actorUserId: STAFF })
const list = (w: World, restaurantId = RESTAURANT) => listHandRefunds({ deposits: w.ledger }, { restaurantId })

async function started(w: World, over: Parameters<World['book']>[0] = {}) {
  const r = await w.book(over)
  if (r.kind !== 'started') throw new Error(`expected started, got ${r.kind}`)
  return r
}

/** The guest pays after the hold lapsed; the automatic refund fails with `failure`. */
async function lateRefundFailed(w: World, failure: 'card_unavailable' | 'other', over: Parameters<World['book']>[0] = {}) {
  const s = await started(w, over)
  w.gateway.completeSession(s.deposit.providerSessionId!) // paid at the provider; the event arrives after the lapse
  w.advance(31 * 60_000)
  await expireDeposits(w.expireDeps)
  w.gateway.refundOutcome = 'failed'
  w.gateway.refundFailure = failure
  await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
  w.gateway.refundOutcome = 'succeeded'
  expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundReason: 'late_payment', refundFailure: failure })
  expect(w.ledger.booking(s.booking.id)!.status).toBe('lapsed')
  return s
}

describe('BOOK-018 AC-1: a lapsed booking whose late payment could not be refunded (closed card) is listed', () => {
  it('lists name, phone, amount, booking date and time, when they paid and the reason', async () => {
    const w = paymentWorld()
    const s = await lateRefundFailed(w, 'card_unavailable', { name: 'Chan Tai Man', phone: '+85291230018' })
    const paidAt = row(w, s.deposit.id).paidAt
    expect(paidAt).not.toBeNull()
    expect(await list(w)).toEqual([
      {
        depositId: s.deposit.id, bookingId: s.booking.id, bookingStatus: 'lapsed', name: 'Chan Tai Man', phone: '+85291230018',
        amount: { amountMinor: 40000, currency: 'HKD' }, bookingDate: '2026-12-24', bookingTime: '19:00', paidAt, reason: 'card_unavailable',
      },
    ])
  })

  it('lists every such deposit, oldest payment first', async () => {
    const w = paymentWorld()
    const a = await lateRefundFailed(w, 'card_unavailable', { phone: '+85291230001' })
    w.advance(60_000)
    const b = await lateRefundFailed(w, 'card_unavailable', { phone: '+85291230002' })
    expect((await list(w)).map((d) => d.depositId)).toEqual([a.deposit.id, b.deposit.id])
  })
})

describe('BOOK-018 AC-2: Refunded another way closes it; the booking stays lapsed', () => {
  it('refund_failed -> refunded_elsewhere, one event naming the staff user, no provider call, gone from the list', async () => {
    const w = paymentWorld()
    const s = await lateRefundFailed(w, 'card_unavailable')
    const calls = { ...w.gateway.calls }
    const res = await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))
    expect(res).toMatchObject({ ok: true, deposit: { status: 'refunded_elsewhere', refundFailure: null } })
    expect(w.ledger.events.at(-1)).toMatchObject({ depositId: s.deposit.id, type: 'refunded_elsewhere', actor: 'user', userId: STAFF })
    expect(w.gateway.calls).toEqual(calls)
    expect(await list(w)).toEqual([])
    expect(w.ledger.booking(s.booking.id)!.status).toBe('lapsed')
  })

  it('R68: a second press is conflict with refunded_elsewhere and writes nothing', async () => {
    const w = paymentWorld()
    const s = await lateRefundFailed(w, 'card_unavailable')
    expect((await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))).ok).toBe(true)
    const events = w.ledger.events.length
    expect(await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))).toEqual({ ok: false, reason: 'conflict', status: 'refunded_elsewhere' })
    expect(w.ledger.events).toHaveLength(events)
  })

  it('R68: two concurrent presses -> exactly one moves and one event row', async () => {
    const w = paymentWorld()
    const s = await lateRefundFailed(w, 'card_unavailable')
    const results = await Promise.all([1, 2, 3].map(() => markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(w.ledger.eventsOf(s.deposit.id).filter((e) => e === 'refunded_elsewhere:user')).toHaveLength(1)
  })
})

describe('BOOK-018 AC-3 / R67: scoped to the restaurant', () => {
  it("another restaurant's staff neither see it listed nor can close it (not_found, nothing written)", async () => {
    const w = paymentWorld()
    const s = await lateRefundFailed(w, 'card_unavailable')
    expect(await list(w, OTHER_RESTAURANT)).toEqual([])
    const events = w.ledger.events.length
    expect(await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id, OTHER_RESTAURANT))).toEqual({ ok: false, reason: 'not_found' })
    expect(row(w, s.deposit.id).status).toBe('refund_failed')
    expect(w.ledger.events).toHaveLength(events)
  })
})

describe('BOOK-018 AC-4: only closed-card late payments; none -> nothing listed', () => {
  it('nothing to refund -> an empty list', async () => {
    const w = paymentWorld()
    await started(w)
    expect(await list(w)).toEqual([])
  })

  it("a late payment that failed for another reason, below the sweep's cap, stays with the sweep: not listed and not staff's to close", async () => {
    const w = paymentWorld()
    const s = await lateRefundFailed(w, 'other')
    expect(await list(w)).toEqual([])
    expect(await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))).toEqual({ ok: false, reason: 'conflict', status: 'refund_failed' })
  })

  it('a closed-card failure on a staff refund (booking visible, BOOK-017 row action) is not listed', async () => {
    const w = paymentWorld()
    const s = await started(w)
    await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
    w.ledger.setBookingStatus(s.booking.id, 'cancelled')
    w.gateway.refundOutcome = 'failed'
    w.gateway.refundFailure = 'card_unavailable'
    await refundDeposit(w.decisionDeps, { ...input(s.booking.id), reason: 'staff' })
    expect(row(w, s.deposit.id)).toMatchObject({ status: 'refund_failed', refundReason: 'staff', refundFailure: 'card_unavailable' })
    expect(await list(w)).toEqual([])
  })

  it('a late payment refunded automatically is not listed', async () => {
    const w = paymentWorld()
    const s = await started(w)
    w.gateway.completeSession(s.deposit.providerSessionId!)
    w.advance(31 * 60_000)
    await expireDeposits(w.expireDeps)
    await w.deliver(w.gateway.completeSession(s.deposit.providerSessionId!))
    expect(row(w, s.deposit.id).status).toBe('refunded')
    expect(await list(w)).toEqual([])
  })
})

/** Runs the sweep until the late refund has used every attempt (each one fails with 'other'). */
async function sweepUntilGaveUp(w: World, depositId: string) {
  w.gateway.refundOutcome = 'failed'
  w.gateway.refundFailure = 'other'
  for (let attempt = 2; attempt <= LATE_REFUND_MAX_ATTEMPTS; attempt++) {
    w.advance(LATE_REFUND_BACKOFF_BASE_MS * LATE_REFUND_BACKOFF_FACTOR ** (attempt - 2) + 1_000)
    await redriveStalledRefunds(w.redriveDeps)
    expect(row(w, depositId)).toMatchObject({ status: 'refund_failed', refundAttempts: attempt })
  }
  w.gateway.refundOutcome = 'succeeded'
}

describe('BOOK-018 AC-4 (main 2026-12-02): the sweep gave up -> listed and closable', () => {
  it("below the cap: not listed, refused (conflict), and the sweep claims it; at the cap: listed 'gave_up', closable, and the sweep never claims it", async () => {
    const w = paymentWorld()
    const s = await lateRefundFailed(w, 'other')
    expect(await list(w)).toEqual([])
    expect((await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))).ok).toBe(false)

    await sweepUntilGaveUp(w, s.deposit.id)
    expect(row(w, s.deposit.id).refundAttempts).toBe(LATE_REFUND_MAX_ATTEMPTS)
    expect(await list(w)).toEqual([expect.objectContaining({ depositId: s.deposit.id, reason: 'gave_up', bookingStatus: 'lapsed' })])

    // The sweep and the list never select the same row: a further sweep claims nothing.
    const calls = { ...w.gateway.calls }
    w.advance(7 * 24 * 60 * 60_000)
    expect((await redriveStalledRefunds(w.redriveDeps)).lateRefundsRetried).toBe(0)
    expect(w.gateway.calls).toEqual(calls)

    const res = await markDepositRefundedElsewhere(w.decisionDeps, input(s.booking.id))
    expect(res).toMatchObject({ ok: true, deposit: { status: 'refunded_elsewhere' } })
    expect(w.ledger.eventsOf(s.deposit.id).filter((e) => e === 'refunded_elsewhere:user')).toHaveLength(1)
    expect(await list(w)).toEqual([])
  })

  it('a late payment whose booking was not lapsed (left awaiting_deposit another way) is listed with its booking status', async () => {
    const w = paymentWorld()
    const s = await lateRefundFailed(w, 'card_unavailable')
    w.ledger.setBookingStatus(s.booking.id, 'cancelled')
    expect(await list(w)).toEqual([expect.objectContaining({ depositId: s.deposit.id, bookingStatus: 'cancelled', reason: 'card_unavailable' })])
  })
})

describe('BOOK-018: migration 101 and the app agree on the sweep cap', () => {
  it('booking_deposit_late_refund_max_attempts() returns LATE_REFUND_MAX_ATTEMPTS (the number the sweep passes as p_max_attempts)', () => {
    const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/101_booking_deposit_hand_refund.sql'), 'utf8')
    const body = /FUNCTION public\.booking_deposit_late_refund_max_attempts\(\)\s*RETURNS int AS \$\$\s*SELECT (\d+)\s*\$\$/.exec(sql)
    expect(Number(body?.[1])).toBe(LATE_REFUND_MAX_ATTEMPTS)
  })
})
