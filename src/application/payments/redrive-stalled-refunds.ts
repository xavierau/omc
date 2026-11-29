/**
 * BOOK-014 (review finding 1b; threat R56, R57): the stalled-refund step of
 * the 5-minute booking-reminders cron. A deposit in refund_pending with no
 * refund id for over 10 minutes is a refund that was never issued (the call
 * failed and so did recording it, or the process died between the claim and
 * the call). It is re-driven with the SAME attempt, so the same idempotency
 * key: a refund the provider did make comes back instead of a second one, and
 * one past the key window is answered "already refunded" (finding 1c).
 * A re-drive the provider refuses ends refund_failed (staff see Retry); one
 * with no answer stays refund_pending and is swept again, so a row is swept
 * until it gets an answer. W6d r2: the re-drive first lists the payment's
 * refunds at the provider and adopts a pending or succeeded one instead of
 * calling again (issue-refund.ts).
 *
 * W6f F2 (owner: a refund that may still come back has a recorded state
 * updated from the provider): an attempt the provider answered pending, with
 * its refund id recorded, used to rely only on its webhook. After 15 minutes
 * pending the sweep reads its status back from the provider (getRefundStatus)
 * and settles it through the same finish path as the refund webhook (actor
 * provider). It never creates a refund for them. Still pending, or the read
 * gets no answer, leaves the row for the next run.
 *
 * W6-fix F2: the same step then retries late-payment refunds that ended
 * refund_failed, each as a new attempt, with backoff and a cap
 * (late-refund-retries.ts). Staff-path refund_failed stays staff-driven.
 */
import type { BookingDeposit } from '@/domain/entities/booking-deposit'
import type { BookingDepositStore, PaymentLog, PendingRefundToReread } from '@/domain/ports/booking-deposit'
import { PaymentGatewayError, type PaymentGatewayRegistry, type ProviderRefundState } from '@/domain/ports/payment-gateway'
import { issueRefund } from './issue-refund'
import {
  LATE_REFUND_BACKOFF_BASE_MS,
  LATE_REFUND_BACKOFF_FACTOR,
  LATE_REFUND_MAX_ATTEMPTS,
  noteLateRefundFailure,
} from './late-refund-retries'

export { LATE_REFUND_BACKOFF_BASE_MS, LATE_REFUND_BACKOFF_FACTOR, LATE_REFUND_MAX_ATTEMPTS }

/** Longer than any refund call (10 s timeout, one retry), so a call in flight is never doubled. */
export const STALLED_REFUND_AFTER_MS = 10 * 60_000
/** W6f F2: a pending refund whose webhook has not settled it by now is read back from the provider. */
export const PENDING_REFUND_REREAD_AFTER_MS = 15 * 60_000
export const REDRIVE_BATCH = 50
const REDRIVE_CONCURRENCY = 5

export interface RedriveRefundsDeps {
  deposits: Pick<
    BookingDepositStore,
    | 'listStalledRefunds'
    | 'listPendingRefunds'
    | 'claimLateRefundRetries'
    | 'finishRefund'
    | 'recordRefundRef'
    | 'adoptProviderRefunds'
    | 'noteRefundFailure'
  >
  registry: PaymentGatewayRegistry
  log: PaymentLog
}

export interface RedriveRefundsResult {
  refundsRedriven: number
  /** W6-fix F2: late-payment refunds retried as a new attempt this run. */
  lateRefundsRetried: number
}

/** One row's failure (e.g. the database write after the call) never stops the batch; the row is swept again next run. */
async function redrive(deps: RedriveRefundsDeps, deposit: BookingDeposit): Promise<void> {
  try {
    const after = await issueRefund(deps, deposit)
    deps.log('info', 'deposit.refund_redriven', { depositId: deposit.id, attempt: deposit.refundAttempts, status: after.status })
    noteLateRefundFailure(deps.log, after)
  } catch (err) {
    deps.log('error', 'deposit.refund_redrive_failed', { depositId: deposit.id, attempt: deposit.refundAttempts, error: (err as Error).message })
  }
}

/** W6f F2: the provider's current status of a pending refund settles it, as the refund webhook does. Never creates one. */
async function reread(deps: RedriveRefundsDeps, pending: PendingRefundToReread): Promise<void> {
  const { deposit, attempt, refundRef } = pending
  const ids = { depositId: deposit.id, attempt, refundRef }
  try {
    let read: ProviderRefundState
    try {
      read = await deps.registry.get(deposit.providerCode).getRefundStatus({ accountRef: deposit.providerAccountId, refundRef })
    } catch (err) {
      if (!(err instanceof PaymentGatewayError)) throw err
      deps.log('warn', 'deposit.pending_refund_status_unknown', { ...ids, code: err.code })
      return
    }
    if (read.status === 'pending') return
    const finished = await deps.deposits.finishRefund({
      depositId: deposit.id,
      attempt: null,
      outcome: read.status === 'succeeded' ? 'refunded' : 'refund_failed',
      refundRef,
      actor: 'provider',
    })
    // BOOK-017 (R70): the reason comes from this read.
    if (read.status === 'failed' && read.failure) await deps.deposits.noteRefundFailure({ depositId: deposit.id, refundRef, failure: read.failure })
    deps.log('info', 'deposit.pending_refund_reread', { ...ids, provider: read.status, status: finished?.status ?? deposit.status })
    if (finished) noteLateRefundFailure(deps.log, finished)
  } catch (err) {
    deps.log('error', 'deposit.pending_refund_reread_failed', { ...ids, error: (err as Error).message })
  }
}

async function inBatches<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += REDRIVE_CONCURRENCY) {
    await Promise.all(items.slice(i, i + REDRIVE_CONCURRENCY).map(run))
  }
}

export async function redriveStalledRefunds(deps: RedriveRefundsDeps): Promise<RedriveRefundsResult> {
  const stalled = await deps.deposits.listStalledRefunds(REDRIVE_BATCH, STALLED_REFUND_AFTER_MS)
  await inBatches(stalled, (d) => redrive(deps, d))
  // W6f F2: pending refunds whose webhook never settled them (listed after the re-drive, so a row it just left pending waits 15 min).
  const pending = await deps.deposits.listPendingRefunds(REDRIVE_BATCH, PENDING_REFUND_REREAD_AFTER_MS)
  await inBatches(pending, (p) => reread(deps, p))
  // F2: claimed as a new attempt (refund_pending) first; a crash before the call leaves a stalled row the next run re-drives.
  const late = await deps.deposits.claimLateRefundRetries({
    limit: REDRIVE_BATCH,
    maxAttempts: LATE_REFUND_MAX_ATTEMPTS,
    baseMs: LATE_REFUND_BACKOFF_BASE_MS,
    factor: LATE_REFUND_BACKOFF_FACTOR,
  })
  await inBatches(late, (d) => redrive(deps, d))
  return { refundsRedriven: stalled.length, lateRefundsRetried: late.length }
}
