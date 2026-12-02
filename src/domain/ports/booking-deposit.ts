/**
 * BOOK-014: ports the deposit use cases depend on. The Supabase adapter is
 * `src/infrastructure/supabase/repositories/booking-deposit-repository.ts`
 * (migration 097 RPCs); tests use `src/test-utils/fake-booking-deposit.ts`,
 * which keeps the same CAS rules (first transition wins, loser gets null).
 *
 * Every staff-facing read and write is scoped by restaurant in the query
 * itself (R58; memory principle_authorize_by_scoped_query). Provider-facing
 * lookups use only references WE stored (R49): the session id, the payment
 * ref, the link token hash; never provider metadata.
 */
import type { BookingRequest, BookingSource, BookingStatus, NewBookingRequest } from '@/domain/entities/booking-request'
import type { BookingDeposit, DepositActor, HandRefundReason, NewDepositHold, RefundReason } from '@/domain/entities/booking-deposit'
import type { MerchantAccountUpdate, MerchantPaymentAccount } from '@/domain/entities/merchant-payment-account'
import type { PaymentProviderCode, ProviderRefund, ProviderRefundFailure } from '@/domain/ports/payment-gateway'
import type { RoomCheck, RoomRefusal } from '@/domain/services/booking-room'
import type { Money } from '@/domain/value-objects/money'

export type MarkDepositPaidResult =
  | { outcome: 'paid'; deposit: BookingDeposit; booking: BookingRequest }
  /** The hold lapsed first (R57): the deposit is refund_pending (late_payment) and must be refunded. */
  | { outcome: 'late'; deposit: BookingDeposit }
  | { outcome: 'duplicate'; deposit: BookingDeposit }
  | { outcome: 'not_found' }

export interface BeginRefundArgs {
  depositId: string
  restaurantId: string
  /** 'paid' = Refund / decline; 'refund_failed' = Retry. */
  from: 'paid' | 'refund_failed'
  reason: Exclude<RefundReason, 'late_payment' | 'provider_dashboard'>
  /** 'paid' only moves while the booking is in one of these. */
  bookingStatuses: readonly BookingStatus[]
  actor: DepositActor
  at: Date
}

/**
 * Review finding 2: a refund settles only through the attempt that created it.
 * W6d r2: it sets ONE attempt's provider status (refunded -> succeeded, refund_failed -> failed; CAS as
 * AttemptProviderStatus) and the deposit follows its attempts; null unless the deposit's status changed.
 * - `attempt` set (the refund call of that attempt): records `refundRef` for it first. With no
 *   `refundRef` (an app-side failure, or "already refunded") it settles only an attempt with no id.
 * - `attempt` null (a refund webhook): `refundRef` is matched to the attempt it was recorded for; an id
 *   never recorded changes nothing. A failed id never succeeds later (terminal; W6c/W6d). A succeeded
 *   refund the provider fails later moves a refunded deposit back to refund_failed when no other attempt
 *   succeeded or is open (W6c). The caller passes the provider's CURRENT refund status, never a webhook
 *   payload's (W6d).
 * W6-fix F1: `attempt` null with a null `refundRef` settles nothing (a payment-level "refunded" event,
 * Stripe charge.refunded, fires while a refund is still pending); see `settleProviderRefund`.
 */
/**
 * W6d r2: the provider status of one refund attempt (097 booking_deposit_refund_attempts.provider_status).
 * 'unknown' = claimed, or the refund call errored with no answer. failed is terminal; succeeded may only
 * become failed (the provider failed it after it succeeded, W6c). The deposit's refund status follows its
 * attempts: refunded when any succeeded, refund_pending while any is unknown or pending, refund_failed
 * when all failed.
 */
export type AttemptProviderStatus = 'unknown' | 'pending' | 'succeeded' | 'failed'

export interface FinishRefundArgs {
  depositId: string
  /** The attempt the refund call made; null = a refund webhook. */
  attempt: number | null
  outcome: 'refunded' | 'refund_failed'
  refundRef: string | null
  actor: Extract<DepositActor['kind'], 'provider' | 'system'>
  /**
   * BOOK-017 R1 (review F1/F5): with outcome refund_failed and a refundRef, why the provider's READ
   * says it failed. Stored in the same transaction as the move (098
   * finish_booking_deposit_refund_with_failure), and the deposit returned already carries it.
   */
  failure?: ProviderRefundFailure
}

/** W6f F2: a refund attempt the provider answered pending, with the refund id it returned. */
export interface PendingRefundToReread {
  deposit: BookingDeposit
  attempt: number
  refundRef: string
}

export interface KeepDepositArgs {
  depositId: string
  restaurantId: string
  bookingStatuses: readonly BookingStatus[]
  actorUserId: string
  at: Date
}

/** BOOK-017 (R67, R68, R69): staff refunded the guest another way. */
export interface MarkRefundedElsewhereArgs {
  depositId: string
  restaurantId: string
  actorUserId: string
}

export interface BookingDepositStore {
  findBySession(providerCode: PaymentProviderCode, sessionRef: string): Promise<BookingDeposit | null>
  findByPaymentRef(providerCode: PaymentProviderCode, paymentRef: string): Promise<BookingDeposit | null>
  findByLinkTokenHash(hash: string): Promise<BookingDeposit | null>
  /** R58: scoped by restaurant in the query; a foreign booking id is null. */
  findByBookingForRestaurant(restaurantId: string, bookingId: string): Promise<BookingDeposit | null>
  /** Stores the session once (awaiting, none stored yet); null when nothing changed. */
  attachSession(depositId: string, session: { sessionRef: string; url: string }): Promise<BookingDeposit | null>
  /** R54: the provider failed at submit; booking + hold lapse now. */
  abandon(depositId: string): Promise<BookingDeposit | null>
  /** R57: one transaction under the deposit row lock. */
  markPaid(args: { depositId: string; paymentRef: string; at: Date }): Promise<MarkDepositPaidResult>
  /** R55: lapses expired awaiting holds by the database clock; `depositId` narrows to one. */
  lapseExpired(limit: number, depositId?: string): Promise<BookingDeposit[]>
  /** R56: CAS; the winner gets the row with refundAttempts + 1, every other caller null. */
  beginRefund(args: BeginRefundArgs): Promise<BookingDeposit | null>
  finishRefund(args: FinishRefundArgs): Promise<BookingDeposit | null>
  /**
   * Review finding 2: the refund id the provider returned for `attempt`, recorded as soon as it is
   * known (whatever its status), so a later webhook is matched to the attempt that made it. Also the
   * deposit's current refund id while that attempt is current and pending.
   */
  recordRefundRef(args: { depositId: string; attempt: number; refundRef: string }): Promise<void>
  /**
   * Review finding 1b: refund_pending deposits with no refund id whose last change is older than
   * `olderThanMs` by the database clock (a refund that was never issued), oldest first, at most `limit`.
   */
  listStalledRefunds(limit: number, olderThanMs: number): Promise<BookingDeposit[]>
  /**
   * W6f F2: refund attempts of refund_pending deposits whose refund is pending at the provider, with a
   * recorded refund id, and whose provider status last changed more than `olderThanMs` ago by the
   * database clock; oldest first, at most `limit`. Read only: the sweep reads each one's status back
   * from the provider (its webhook may never come).
   */
  listPendingRefunds(limit: number, olderThanMs: number): Promise<PendingRefundToReread[]>
  /**
   * W6d r2 (no duplicate refund request): what the provider has for the payment, adopted for the deposit's
   * CURRENT attempt `attempt` (null unless the deposit is refund_pending at that attempt). W6f I-4: only
   * when exactly one pending or succeeded refund covers the whole deposit (same currency); anything else
   * throws and changes nothing. A listed refund
   * recorded on an attempt gives that attempt its status; a pending or succeeded one recorded nowhere is
   * recorded on the current attempt if it has no id yet; a current attempt still without one made none
   * (failed). The deposit then follows its attempts. Returns the deposit after.
   */
  adoptProviderRefunds(args: { depositId: string; attempt: number; refunds: readonly ProviderRefund[] }): Promise<BookingDeposit | null>
  /** W6-fix F4: the attempt `refundRef` was recorded for on this deposit, or null when it was never recorded. */
  refundAttemptOf(args: { depositId: string; refundRef: string }): Promise<number | null>
  /**
   * W6-fix F7: the provider says the payment was fully refunded outside the app (every refund on it
   * succeeded). Only a `paid` deposit with no refund attempt of ours moves, to refunded with reason
   * provider_dashboard and actor provider; anything else is null.
   */
  settleProviderRefund(args: { depositId: string }): Promise<BookingDeposit | null>
  /**
   * W6-fix F2: late-payment refunds that ended refund_failed and are due again, claimed as a NEW
   * attempt (refund_failed -> refund_pending, attempts + 1, actor cron) under the row lock. Due = fewer
   * than `maxAttempts` attempts and the current attempt was claimed at least
   * `baseMs * factor^(attempts - 1)` ago by the database clock. Oldest first, at most `limit`.
   */
  claimLateRefundRetries(args: { limit: number; maxAttempts: number; baseMs: number; factor: number }): Promise<BookingDeposit[]>
  keep(args: KeepDepositArgs): Promise<BookingDeposit | null>
  /**
   * BOOK-017 (R70): why the provider failed the refund `refundRef`, as read back from the provider
   * (never a webhook payload). Stored once on the attempt that recorded that id, and only while that
   * attempt is failed; card_unavailable also marks the deposit (refundFailure). Otherwise a no-op.
   */
  noteRefundFailure(args: { depositId: string; refundRef: string; failure: ProviderRefundFailure }): Promise<void>
  /**
   * BOOK-017 (R67, R68, R69): refund_failed -> refunded_elsewhere (terminal), scoped by restaurant in
   * the query, one CAS (the loser gets null) and one deposit_events row naming the staff user. A
   * late-payment refund is not staff's to close (null; the sweep re-drives it), except when its card
   * is unavailable or the sweep gave up (BOOK-018, migration 101: the sweep never claims those). No
   * provider call.
   */
  markRefundedElsewhere(args: MarkRefundedElsewhereArgs): Promise<BookingDeposit | null>
}

/**
 * BOOK-018 (spec AC-1, AC-4): a late-payment deposit (the hold lapsed before the guest paid) whose
 * automatic refund failed and that nothing will retry: the card is closed, or the sweep gave up
 * (LATE_REFUND_MAX_ATTEMPTS). Its booking is hidden from staff (lapsed) or not why the money is owed
 * (owner ruling 2026-12-02: listed whatever the booking status, which each row shows).
 */
export interface HandRefundDeposit {
  depositId: string
  bookingId: string
  bookingStatus: BookingStatus
  name: string | null
  phone: string | null
  amount: Money
  bookingDate: string
  /** HH:MM */
  bookingTime: string
  paidAt: string | null
  reason: HandRefundReason
}

export interface HandRefundDepositReader {
  /**
   * R67 / spec AC-3: scoped by restaurant in the query. Only refund_failed late payments with the
   * card unavailable or past the sweep's last attempt (handRefundReasonOf); a late payment the sweep
   * still retries is not listed (AC-4). Oldest payment first.
   */
  listHandRefunds(restaurantId: string): Promise<HandRefundDeposit[]>
}

export type InsertWithDepositResult =
  | { ok: true; booking: BookingRequest; deposit: BookingDeposit }
  | { ok: false; refusal: RoomRefusal | { kind: 'pending_cap' } }

/**
 * Spec AC-5 / R54 / R55: a diner channel's booking + its deposit, written in
 * one transaction with the seat check and (when `maxPending` is given) the
 * per-phone cap (insert_booking_request_if_room, migration 097).
 */
export interface DepositBookingWriter {
  insertWithDeposit(request: NewBookingRequest, check: RoomCheck, hold: NewDepositHold, maxPending: number | null): Promise<InsertWithDepositResult>
}

export interface MerchantPaymentAccountReader {
  /** The restaurant's account for deposits (one per restaurant is used), any status. */
  findForRestaurant(restaurantId: string): Promise<MerchantPaymentAccount | null>
}

/** BOOK-021 (R78): whether any restaurant has a deposit that is not final (NON_FINAL_DEPOSIT_STATUSES). */
export interface DepositActivityReader {
  hasNonFinal(): Promise<boolean>
}

/**
 * BOOK-014 W2 (R52, R58): the onboarding routes and the provider's account
 * events write the account. A provider account id is created server side and
 * stored here before any onboarding link exists; an event finds its row only
 * by the provider account id WE stored.
 */
export interface MerchantPaymentAccountStore extends MerchantPaymentAccountReader {
  findForRestaurantByProvider(restaurantId: string, providerCode: PaymentProviderCode): Promise<MerchantPaymentAccount | null>
  findByProviderAccount(providerCode: PaymentProviderCode, providerAccountId: string): Promise<MerchantPaymentAccount | null>
  /** A new pending account for the restaurant. If a concurrent connect stored one first, that row comes back instead. */
  link(input: { restaurantId: string; providerCode: PaymentProviderCode; providerAccountId: string }): Promise<MerchantPaymentAccount>
  /** A disconnected (or id-less) row gets a new provider account, back to pending; null when the row is no longer replaceable. */
  relink(input: { restaurantId: string; accountId: string; providerAccountId: string }): Promise<MerchantPaymentAccount | null>
  /**
   * BOOK-016: a row of this restaurant that is not active (pending, restricted, disconnected or id-less)
   * takes a LINKED provider account, back to pending; null when the row turned active meanwhile.
   * Throws when another restaurant holds that provider account (one restaurant per account, threat A4).
   */
  replaceUnlessActive(input: { restaurantId: string; accountId: string; providerAccountId: string }): Promise<MerchantPaymentAccount | null>
  /**
   * Writes a status onto the row only while it still holds `providerAccountId`; null when it no longer does.
   * W6-fix F6: with `eventAt` (the provider event's time) the write also needs `last_webhook_at` to be
   * unset or not newer than it, and stores it there; an older event than the stored one is null.
   */
  applyStatus(input: {
    accountId: string
    providerAccountId: string
    update: MerchantAccountUpdate
    at: Date
    eventAt?: Date
  }): Promise<MerchantPaymentAccount | null>
}

/**
 * BOOK-014 W6a (spec UI table, AI agent "Lapsed"): the bookings of holds that
 * just lapsed, so the AI agent's diners can be told. `personalAgent` is a
 * booking made through the PAP API (it carries a status token); source
 * 'agent' without it is the WhatsApp AI agent. Scoped by restaurant id.
 */
export interface LapsedHoldBooking {
  id: string
  restaurantId: string
  phone: string | null
  source: BookingSource
  personalAgent: boolean
  bookingDate: string
  /** HH:MM */
  bookingTime: string
  partySize: number
}

export interface LapsedHoldBookingReader {
  findForDeposits(refs: ReadonlyArray<{ restaurantId: string; bookingId: string }>): Promise<LapsedHoldBooking[]>
}

/** The webhook idempotency claim (processed_webhooks, R48). */
export interface WebhookClaimStore {
  claim(key: string): Promise<'new' | 'duplicate' | 'error'>
  release(key: string): Promise<void>
}

/** Server log for payments; the adapter redacts key-shaped strings (R63). */
export type PaymentLog = (level: 'info' | 'warn' | 'error', event: string, data?: Record<string, unknown>) => void
