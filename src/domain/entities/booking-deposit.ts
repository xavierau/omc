/**
 * BOOK-014: the deposit of one booking (table `booking_deposits`, migration
 * 097). Every move is a conditional write in the database (CAS on the from
 * status, R56, R57); this module holds the vocabulary and the transition
 * table both the SQL and the in-memory fakes follow.
 *
 *   awaiting -> paid | lapsed
 *   lapsed -> refund_pending            (a payment after the lapse: late_payment, R57)
 *   paid -> refund_pending | kept       (decline / staff Refund; staff Keep)
 *   refund_pending -> refunded | refund_failed
 *   refund_failed -> refund_pending     (Retry)
 *   refund_failed -> refunded           (the provider confirms a refund we had marked failed)
 *   refunded -> refund_failed           (W6c: the provider reports the refund we recorded failed after it succeeded)
 *   paid -> refunded                    (W6-fix F7: refunded in the provider's dashboard; reason provider_dashboard)
 *   refund_failed -> refunded_elsewhere (BOOK-017: staff refunded the guest another way; terminal, R68)
 */
import type { PaymentProviderCode, ProviderRefundFailure } from '@/domain/ports/payment-gateway'
import type { BookingDepositView, BookingStatus } from '@/domain/entities/booking-request'
import type { Money } from '@/domain/value-objects/money'

export type DepositStatus = 'awaiting' | 'paid' | 'lapsed' | 'refund_pending' | 'refunded' | 'refund_failed' | 'kept' | 'refunded_elsewhere'
/** W6-fix F7: 'provider_dashboard' = refunded outside the app (Stripe dashboard); never a staff choice. */
export type RefundReason = 'declined' | 'late_payment' | 'staff' | 'provider_dashboard'
/** Who started the booking: a diner channel holds 30 minutes, staff 24 hours (spec Q3). */
export type DepositHolder = 'diner' | 'staff'

export const DEPOSIT_TRANSITIONS: Readonly<Record<DepositStatus, readonly DepositStatus[]>> = {
  awaiting: ['paid', 'lapsed'],
  lapsed: ['refund_pending'],
  paid: ['refund_pending', 'kept', 'refunded'],
  refund_pending: ['refunded', 'refund_failed'],
  refund_failed: ['refund_pending', 'refunded', 'refunded_elsewhere'],
  refunded: ['refund_failed'],
  kept: [],
  refunded_elsewhere: [],
}

/**
 * BOOK-021 (threat R78): a deposit is final when no move can leave its status
 * (kept, refunded_elsewhere). Every other status can still move money or get
 * a provider event (a late payment after a lapse, a refund that later fails),
 * so the webhook and /p stay reachable while one exists.
 */
export const NON_FINAL_DEPOSIT_STATUSES: readonly DepositStatus[] = (Object.keys(DEPOSIT_TRANSITIONS) as DepositStatus[]).filter(
  (status) => DEPOSIT_TRANSITIONS[status].length > 0
)

export function canTransition(from: DepositStatus, to: DepositStatus): boolean {
  return DEPOSIT_TRANSITIONS[from].includes(to)
}

/**
 * Spec AC-7 / Q3. A hosted session lives 30 minutes to 24 hours (Stripe Checkout), so both fit one
 * session. Staff: 24 h minus 2 min, under the adapter's session cap (24 h minus 1 min from creation),
 * so the session never expires before the hold (review finding 5).
 */
export const DINER_HOLD_MS = 30 * 60_000
export const STAFF_HOLD_MS = 24 * 60 * 60_000 - 2 * 60_000

export function holdMsFor(holder: DepositHolder): number {
  return holder === 'staff' ? STAFF_HOLD_MS : DINER_HOLD_MS
}

/**
 * W6-fix F2: the late-refund sweep makes at most this many attempts in all. BOOK-018: past it a
 * late-payment refund_failed deposit is staff's to refund by hand. Migration 101's
 * booking_deposit_late_refund_max_attempts() holds the same number (contract-tested).
 */
export const LATE_REFUND_MAX_ATTEMPTS = 5

/**
 * BOOK-018 (spec AC-1, AC-4): why a late-payment deposit (the hold lapsed before the guest paid) is
 * owed back by hand, or null while the sweep still owns it: card_unavailable = the provider will not
 * refund that card again; gave_up = the sweep used all its attempts. Only refund_failed late payments.
 */
export type HandRefundReason = 'card_unavailable' | 'gave_up'

export function handRefundReasonOf(d: Pick<BookingDeposit, 'status' | 'refundReason' | 'refundAttempts'> & { cardUnavailable: boolean }): HandRefundReason | null {
  if (d.status !== 'refund_failed' || d.refundReason !== 'late_payment') return null
  if (d.cardUnavailable) return 'card_unavailable'
  return d.refundAttempts >= LATE_REFUND_MAX_ATTEMPTS ? 'gave_up' : null
}

/** Spec AC-12, AC-13: staff refund a paid deposit only once the booking is not going ahead. */
export const REFUNDABLE_BOOKING_STATUSES: readonly BookingStatus[] = ['declined', 'cancelled', 'no_show']
/** Spec AC-13: Keep is offered on a cancelled or no-show booking only. */
export const KEEPABLE_BOOKING_STATUSES: readonly BookingStatus[] = ['cancelled', 'no_show']

export interface BookingDeposit {
  id: string
  restaurantId: string
  bookingId: string
  providerCode: PaymentProviderCode
  accountId: string | null
  /** Snapshot at creation: a payment event must come from this account (R49). */
  providerAccountId: string
  amount: Money
  status: DepositStatus
  holdExpiresAt: string
  providerSessionId: string | null
  sessionUrl: string | null
  providerPaymentRef: string | null
  paidAt: string | null
  refundRef: string | null
  refundReason: RefundReason | null
  refundAttempts: number
  /** BOOK-017 (R70): why the provider failed the refund; see refundFailureOf. */
  refundFailure: ProviderRefundFailure | null
  decidedBy: string | null
  decidedAt: string | null
  createdAt: string
}

/**
 * BOOK-017: a deposit's refund failure, only while it is refund_failed (R1 F6): card_unavailable once
 * ANY attempt failed with a closed card (the provider will not refund that card again), else 'other';
 * null in every other status.
 */
export function refundFailureOf(status: DepositStatus, cardUnavailable: boolean): ProviderRefundFailure | null {
  if (status !== 'refund_failed') return null
  return cardUnavailable ? 'card_unavailable' : 'other'
}

/** What the atomic booking + deposit insert writes (insert_booking_request_if_room, p_deposit). */
export interface NewDepositHold {
  id: string
  providerCode: PaymentProviderCode
  accountId: string
  providerAccountId: string
  amount: Money
  holdExpiresAt: string
  /** SHA-256 hex of the /p/<token> (R62); the token itself is never stored. */
  linkTokenHash: string
}

/** R60: who moved a deposit. */
export type DepositActor = { kind: 'user'; userId: string } | { kind: 'provider' } | { kind: 'cron' } | { kind: 'system' }

export function refundIdempotencyKey(depositId: string, attempt: number): string {
  return `refund:${depositId}:${attempt}`
}

/** BOOK-014 W4 (spec AC-14): what a staff list shows of a deposit. */
export function depositViewOf(d: BookingDeposit): BookingDepositView {
  return {
    status: d.status, amount: { ...d.amount }, refundReason: d.refundReason, decidedAt: d.decidedAt, holdExpiresAt: d.holdExpiresAt,
    refundFailure: d.refundFailure,
  }
}

/** BOOK-014 W4 (spec AC-12, AC-13): the deposit moves staff are offered on a row. */
export interface DepositRowActions {
  /** "Deposit held HK$X": paid, and the booking is not going ahead. */
  held: boolean
  refund: boolean
  keep: boolean
  /** refund_failed: a new attempt (R56). BOOK-017: not when the card is closed (the provider would refuse it). */
  retry: boolean
  /** BOOK-017: refund_failed, staff refunded the guest another way (not a late-payment refund: the sweep owns those). */
  refundedElsewhere: boolean
  /** A staff-made booking still waiting for its deposit: Copy link. */
  copyLink: boolean
}

export function depositRowActions(b: { status: BookingStatus; source: string; deposit?: BookingDepositView | null }): DepositRowActions {
  const d = b.deposit
  const none = { held: false, refund: false, keep: false, retry: false, refundedElsewhere: false, copyLink: false }
  if (!d) return none
  const paid = d.status === 'paid'
  return {
    held: paid && REFUNDABLE_BOOKING_STATUSES.includes(b.status),
    refund: paid && REFUNDABLE_BOOKING_STATUSES.includes(b.status),
    keep: paid && KEEPABLE_BOOKING_STATUSES.includes(b.status),
    retry: d.status === 'refund_failed' && d.refundFailure !== 'card_unavailable',
    refundedElsewhere: d.status === 'refund_failed' && d.refundReason !== 'late_payment',
    copyLink: d.status === 'awaiting' && b.status === 'awaiting_deposit' && b.source === 'staff',
  }
}
