/**
 * BOOK-014 (threat R56): the provider refund for a deposit in refund_pending.
 * Called by the caller that WON the move to refund_pending, or by a re-drive
 * of the same attempt (a redelivered late payment, the stalled-refund sweep;
 * review finding 1), always with the idempotency key
 * refund:<deposit id>:<attempt>, for the full paid amount, so a re-drive
 * within the provider's key window returns the same refund.
 *
 * W6d r2 (owner: "don't duplicate request"): before the refund call, every
 * refund on the payment is listed at the provider. If one is pending or
 * succeeded, NO refund is created: what the provider has is adopted for this
 * attempt (adoptProviderRefunds) and the deposit follows it (refunded, or
 * refund_pending until its webhook). A refund is created only when every
 * provider refund failed or there is none. If the list cannot be read,
 * nothing is created and the attempt stays unknown (refund_pending) for the
 * stalled-refund sweep.
 *
 * W6e (review W6cd):
 * - I-1: only a list that got no answer ('unavailable') leaves the attempt
 *   unknown. A definitive refusal (rejected / not found, e.g. a disconnected
 *   account) fails the attempt: refund_failed, so staff see it.
 * - I-3: a partial refund made outside the app is never adopted: nothing is
 *   created (the provider would refuse the full amount), a warn line, and the
 *   attempt fails.
 * - W6f I-4: what the provider has is adopted only when exactly ONE pending or
 *   succeeded refund covers the whole deposit (same currency). A total split
 *   over several refunds is also a partial refund outside the app: adopting it
 *   would record one part, so a later failure of another part went unseen.
 * - I-2: the refund call's answer is never trusted for its status (an
 *   idempotent replay answers what the provider said first). Its id is
 *   recorded (the attempt is pending), then the status is read from the
 *   provider (getRefundStatus, as the webhooks do). An id the list just
 *   reported failed is failed whatever the call answered. If the status
 *   cannot be read, the attempt stays pending with its id for the webhook.
 *
 * Outcomes: succeeded -> refunded; already fully refunded -> refunded
 * (finding 1c); failed, or the provider refused the call (rejected / not
 * found) -> refund_failed (staff see Retry); pending -> stays refund_pending
 * with the refund id stored, and the refund webhook settles it. W6d r2: a
 * call that errored with no answer (unavailable: network, timeout, outage,
 * an idempotency conflict) may still have reached the provider, so the
 * attempt stays unknown (refund_pending) and the stalled-refund sweep
 * reconciles it, never refund_failed.
 *
 * BOOK-017 (R70): a refund the provider READ reports failed (the listing, or
 * getRefundStatus after the call) has its reason noted on its attempt, so
 * staff see a closed card and are not offered Retry. R1 (review F1/F5): this
 * attempt's own failure is settled with its reason in one write (finishRefund
 * `failure`). F4: the note for EARLIER failed refunds seen in the listing is
 * best effort: a failed note is a warn line and never blocks the refund call
 * or fails the answer.
 */
import { refundIdempotencyKey, type BookingDeposit } from '@/domain/entities/booking-deposit'
import type { BookingDepositStore, PaymentLog } from '@/domain/ports/booking-deposit'
import { PaymentGatewayError, type PaymentGatewayRegistry, type ProviderRefund, type ProviderRefundState } from '@/domain/ports/payment-gateway'

export interface IssueRefundDeps {
  registry: PaymentGatewayRegistry
  deposits: Pick<BookingDepositStore, 'finishRefund' | 'recordRefundRef' | 'adoptProviderRefunds' | 'noteRefundFailure'>
  log: PaymentLog
}

export interface IssuedRefund {
  deposit: BookingDeposit
  /** W6d r2: the provider already had a pending or succeeded refund, so none was created. */
  adopted: boolean
}

/** W6f I-4: one non-failed refund, in the deposit's currency, for at least the deposit amount. */
function coversDeposit(live: readonly ProviderRefund[], deposit: BookingDeposit): boolean {
  if (live.length !== 1) return false
  const [only] = live
  return only.amount.currency === deposit.amount.currency && only.amount.amountMinor >= deposit.amount.amountMinor
}

/**
 * BOOK-017: the reasons of the listed refunds the provider failed (a no-op on any attempt not failed).
 * R1 F4: best effort; a failed note never blocks or fails the refund.
 */
async function noteListedFailures(deps: IssueRefundDeps, depositId: string, refunds: readonly ProviderRefund[]): Promise<void> {
  for (const r of refunds) {
    if (r.status !== 'failed' || !r.failure) continue
    try {
      await deps.deposits.noteRefundFailure({ depositId, refundRef: r.refundRef, failure: r.failure })
    } catch (err) {
      deps.log('warn', 'deposit.refund_failure_note_failed', { depositId, refundRef: r.refundRef, error: (err as Error).message })
    }
  }
}

export async function issueRefund(deps: IssueRefundDeps, deposit: BookingDeposit): Promise<BookingDeposit> {
  return (await issueRefundOnce(deps, deposit)).deposit
}

export async function issueRefundOnce(deps: IssueRefundDeps, deposit: BookingDeposit): Promise<IssuedRefund> {
  const attempt = deposit.refundAttempts
  const fail = async (code: string): Promise<IssuedRefund> => {
    deps.log('warn', 'deposit.refund_failed', { depositId: deposit.id, attempt, code })
    const finished = await deps.deposits.finishRefund({ depositId: deposit.id, attempt, outcome: 'refund_failed', refundRef: null, actor: 'system' })
    return { deposit: finished ?? deposit, adopted: false }
  }
  if (deposit.status !== 'refund_pending' || !deposit.providerPaymentRef) return fail('not_refundable')
  const gateway = deps.registry.get(deposit.providerCode)
  const ids = { depositId: deposit.id, attempt }

  let existing: ProviderRefund[]
  try {
    existing = await gateway.listRefunds({ accountRef: deposit.providerAccountId, paymentRef: deposit.providerPaymentRef })
  } catch (err) {
    const code = err instanceof PaymentGatewayError ? err.code : 'internal'
    deps.log('warn', 'deposit.refund_list_failed', { ...ids, code })
    return code === 'unavailable' ? { deposit, adopted: false } : fail(code)
  }
  const live = existing.filter((r) => r.status !== 'failed')
  if (live.length > 0) {
    if (!coversDeposit(live, deposit)) {
      const refundedMinor = live
        .filter((r) => r.amount.currency === deposit.amount.currency)
        .reduce((sum, r) => sum + r.amount.amountMinor, 0)
      deps.log('warn', 'deposit.partial_refund_outside_app', { depositId: deposit.id, refundedMinor, refunds: live.length })
      return fail('partial_refund_outside_app')
    }
    const adopted = await deps.deposits.adoptProviderRefunds({ depositId: deposit.id, attempt, refunds: existing })
    await noteListedFailures(deps, deposit.id, existing)
    const after = adopted ?? deposit
    deps.log('info', 'deposit.refund_adopted', { ...ids, status: after.status, refundRef: after.refundRef })
    return { deposit: after, adopted: true }
  }
  // Every listed refund is failed here (or there is none).
  const listedFailed = new Map(existing.map((r) => [r.refundRef, r.failure ?? 'other'] as const))
  await noteListedFailures(deps, deposit.id, existing)

  let result
  try {
    result = await gateway.refund({
      accountRef: deposit.providerAccountId,
      paymentRef: deposit.providerPaymentRef,
      amount: deposit.amount,
      idempotencyKey: refundIdempotencyKey(deposit.id, attempt),
    })
  } catch (err) {
    const code = err instanceof PaymentGatewayError ? err.code : 'internal'
    deps.log('error', 'deposit.refund_call_failed', { ...ids, code, error: (err as Error).message })
    if (code === 'unavailable') {
      deps.log('warn', 'deposit.refund_outcome_unknown', ids)
      return { deposit, adopted: false }
    }
    return fail(code)
  }

  if (result.status === 'already_refunded') {
    deps.log('info', 'deposit.refund_already_refunded', ids)
    const finished = await deps.deposits.finishRefund({ depositId: deposit.id, attempt, outcome: 'refunded', refundRef: null, actor: 'provider' })
    return { deposit: finished ?? deposit, adopted: false }
  }

  const refundRef = result.refundRef
  await deps.deposits.recordRefundRef({ depositId: deposit.id, attempt, refundRef })
  const pending: IssuedRefund = { deposit: { ...deposit, refundRef }, adopted: false }
  let read: ProviderRefundState
  const replayed = listedFailed.get(refundRef)
  if (replayed) {
    // I-2: an idempotent replay of an answer the provider has since failed.
    deps.log('warn', 'deposit.refund_replay_of_failed', { ...ids, refundRef })
    read = { status: 'failed', failure: replayed }
  } else {
    try {
      read = await gateway.getRefundStatus({ accountRef: deposit.providerAccountId, refundRef })
    } catch (err) {
      deps.log('warn', 'deposit.refund_status_unknown', { ...ids, refundRef, code: err instanceof PaymentGatewayError ? err.code : 'internal' })
      return pending
    }
  }
  if (read.status === 'pending') return pending
  const finished = await deps.deposits.finishRefund({
    depositId: deposit.id,
    attempt,
    outcome: read.status === 'succeeded' ? 'refunded' : 'refund_failed',
    refundRef,
    actor: 'provider',
    ...(read.status === 'failed' && read.failure ? { failure: read.failure } : {}),
  })
  return { deposit: finished ?? deposit, adopted: false }
}
