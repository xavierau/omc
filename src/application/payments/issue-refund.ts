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
 * The refund id is recorded for its attempt as soon as the provider returns
 * it, whatever its status (review finding 2), then:
 * succeeded -> refunded; already fully refunded -> refunded (finding 1c);
 * failed, or the provider refused the call (rejected / not found) ->
 * refund_failed (staff see Retry); pending -> stays refund_pending with the
 * refund id stored, and the refund webhook settles it. W6d r2: a call that
 * errored with no answer (unavailable: network, timeout, outage) may still
 * have reached the provider, so the attempt stays unknown (refund_pending)
 * and the stalled-refund sweep reconciles it, never refund_failed.
 */
import { refundIdempotencyKey, type BookingDeposit } from '@/domain/entities/booking-deposit'
import type { BookingDepositStore, PaymentLog } from '@/domain/ports/booking-deposit'
import { PaymentGatewayError, type PaymentGatewayRegistry, type ProviderRefund } from '@/domain/ports/payment-gateway'

export interface IssueRefundDeps {
  registry: PaymentGatewayRegistry
  deposits: Pick<BookingDepositStore, 'finishRefund' | 'recordRefundRef' | 'adoptProviderRefunds'>
  log: PaymentLog
}

export interface IssuedRefund {
  deposit: BookingDeposit
  /** W6d r2: the provider already had a pending or succeeded refund, so none was created. */
  adopted: boolean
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
    deps.log('warn', 'deposit.refund_list_failed', { ...ids, code: err instanceof PaymentGatewayError ? err.code : 'internal' })
    return { deposit, adopted: false }
  }
  if (existing.some((r) => r.status !== 'failed')) {
    const adopted = await deps.deposits.adoptProviderRefunds({ depositId: deposit.id, attempt, refunds: existing })
    const after = adopted ?? deposit
    deps.log('info', 'deposit.refund_adopted', { ...ids, status: after.status, refundRef: after.refundRef })
    return { deposit: after, adopted: true }
  }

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

  await deps.deposits.recordRefundRef({ depositId: deposit.id, attempt, refundRef: result.refundRef })
  if (result.status === 'pending') return { deposit: { ...deposit, refundRef: result.refundRef }, adopted: false }
  const finished = await deps.deposits.finishRefund({
    depositId: deposit.id,
    attempt,
    outcome: result.status === 'succeeded' ? 'refunded' : 'refund_failed',
    refundRef: result.refundRef,
    actor: 'provider',
  })
  return { deposit: finished ?? deposit, adopted: false }
}
