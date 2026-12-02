/**
 * BOOK-014: booking deposits (`booking_deposits`, migration 097).
 *
 * Every transition is one of 097's RPCs: a conditional write with its
 * deposit_events row in the same transaction (R56, R57, R60). Staff lookups
 * are scoped by restaurant in the query (R58); provider lookups use only the
 * references we stored (R49). 22P02 (not a uuid) is a miss, like an unknown id.
 * BOOK-017: migration 098 adds refund_card_unavailable (read as refundFailure),
 * the failure-reason note and the refunded_elsewhere move.
 * BOOK-018: the "Deposits to refund by hand" list (101 lets the move close those).
 */
import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import {
  LATE_REFUND_MAX_ATTEMPTS,
  NON_FINAL_DEPOSIT_STATUSES,
  handRefundReasonOf,
  refundFailureOf,
  type BookingDeposit,
  type DepositActor,
  type NewDepositHold,
} from '@/domain/entities/booking-deposit'
import type { BookingStatus, NewBookingRequest } from '@/domain/entities/booking-request'
import type {
  BeginRefundArgs,
  BookingDepositStore,
  DepositActivityReader,
  DepositBookingWriter,
  FinishRefundArgs,
  HandRefundDeposit,
  HandRefundDepositReader,
  InsertWithDepositResult,
  KeepDepositArgs,
  MarkDepositPaidResult,
  MarkRefundedElsewhereArgs,
  PendingRefundToReread,
} from '@/domain/ports/booking-deposit'
import type { PaymentProviderCode, ProviderRefund, ProviderRefundFailure } from '@/domain/ports/payment-gateway'
import type { RoomCheck } from '@/domain/services/booking-room'
import { bookingInsertRow, toBookingRequest } from './booking-request-repository'

const DEPOSIT_COLUMNS =
  'id, restaurant_id, booking_id, account_id, provider_code, provider_account_id, amount_minor, currency, status, hold_expires_at, provider_session_id, session_url, provider_payment_ref, paid_at, refund_ref, refund_reason, refund_attempts, refund_card_unavailable, decided_by, decided_at, created_at'

interface DepositRow {
  id: string
  restaurant_id: string
  booking_id: string
  account_id: string | null
  provider_code: PaymentProviderCode
  provider_account_id: string
  amount_minor: number
  currency: string
  status: BookingDeposit['status']
  hold_expires_at: string
  provider_session_id: string | null
  session_url: string | null
  provider_payment_ref: string | null
  paid_at: string | null
  refund_ref: string | null
  refund_reason: BookingDeposit['refundReason']
  refund_attempts: number
  /** 098: DEPOSIT_COLUMNS selects it and every RPC returns the whole row. */
  refund_card_unavailable: boolean
  decided_by: string | null
  decided_at: string | null
  created_at: string
}

type BookingRow = Parameters<typeof toBookingRequest>[0]

export function toBookingDeposit(row: DepositRow): BookingDeposit {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    bookingId: row.booking_id,
    providerCode: row.provider_code,
    accountId: row.account_id,
    providerAccountId: row.provider_account_id,
    amount: { amountMinor: row.amount_minor, currency: row.currency },
    status: row.status,
    holdExpiresAt: row.hold_expires_at,
    providerSessionId: row.provider_session_id,
    sessionUrl: row.session_url,
    providerPaymentRef: row.provider_payment_ref,
    paidAt: row.paid_at,
    refundRef: row.refund_ref,
    refundReason: row.refund_reason,
    refundAttempts: row.refund_attempts,
    refundFailure: refundFailureOf(row.status, row.refund_card_unavailable),
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
  }
}

/** The p_deposit object insert_booking_request_if_room accepts (exactly these keys). */
export function depositInsertRow(hold: NewDepositHold) {
  return {
    id: hold.id,
    provider_code: hold.providerCode,
    account_id: hold.accountId,
    provider_account_id: hold.providerAccountId,
    amount_minor: hold.amount.amountMinor,
    currency: hold.amount.currency,
    hold_expires_at: hold.holdExpiresAt,
    link_token_hash: hold.linkTokenHash,
  }
}

/** The one deposit an RPC returned; `rpcDeposits` has mapped the rows already (mapping twice blanked every field, BOOK-014 W4). */
const firstDeposit = (deposits: BookingDeposit[]): BookingDeposit | null => deposits[0] ?? null

type QueryResult = PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>

async function single(query: QueryResult, label: string): Promise<BookingDeposit | null> {
  const { data, error } = await query
  if (error?.code === '22P02') return null
  if (error) throw new Error(`${label}: ${error.message}`)
  return data ? toBookingDeposit(data as DepositRow) : null
}

const deposits = () => createServerSupabaseClient().from('booking_deposits').select(DEPOSIT_COLUMNS)

export const findDepositBySession = (providerCode: PaymentProviderCode, sessionRef: string) =>
  single(deposits().eq('provider_code', providerCode).eq('provider_session_id', sessionRef).maybeSingle(), 'findDepositBySession')

export const findDepositByPaymentRef = (providerCode: PaymentProviderCode, paymentRef: string) =>
  single(deposits().eq('provider_code', providerCode).eq('provider_payment_ref', paymentRef).maybeSingle(), 'findDepositByPaymentRef')

export const findDepositByLinkTokenHash = (hash: string) =>
  single(deposits().eq('link_token_hash', hash).maybeSingle(), 'findDepositByLinkTokenHash')

/** R58: the restaurant is a filter of the query itself. */
export const findDepositByBookingForRestaurant = (restaurantId: string, bookingId: string) =>
  single(deposits().eq('restaurant_id', restaurantId).eq('booking_id', bookingId).maybeSingle(), 'findDepositByBookingForRestaurant')

async function rpcDeposits(fn: string, args: Record<string, unknown>): Promise<BookingDeposit[]> {
  const { data, error } = await createServerSupabaseClient().rpc(fn, args)
  if (error) throw new Error(`${fn}: ${error.message}`)
  return ((data ?? []) as DepositRow[]).map(toBookingDeposit)
}

const actorKind = (actor: DepositActor) => actor.kind
const actorUser = (actor: DepositActor) => (actor.kind === 'user' ? actor.userId : null)

export async function attachDepositSession(depositId: string, session: { sessionRef: string; url: string }) {
  return firstDeposit(
    await rpcDeposits('booking_deposit_attach_session', { p_deposit_id: depositId, p_session_id: session.sessionRef, p_session_url: session.url })
  )
}

export async function abandonDeposit(depositId: string) {
  return firstDeposit(await rpcDeposits('abandon_booking_deposit', { p_deposit_id: depositId }))
}

export async function lapseExpiredDeposits(limit: number, depositId?: string) {
  return rpcDeposits('lapse_expired_booking_deposits', { p_limit: limit, ...(depositId ? { p_deposit_id: depositId } : {}) })
}

interface MarkPaidRow {
  outcome: MarkDepositPaidResult['outcome']
  deposit?: DepositRow
  booking?: BookingRow
}

export async function markDepositPaid(args: { depositId: string; paymentRef: string; at: Date }): Promise<MarkDepositPaidResult> {
  const { data, error } = await createServerSupabaseClient().rpc('mark_booking_deposit_paid', {
    p_deposit_id: args.depositId,
    p_payment_ref: args.paymentRef,
    p_at: args.at.toISOString(),
  })
  if (error || !data) throw new Error(`markDepositPaid: ${error?.message ?? 'no result'}`)
  const result = data as MarkPaidRow
  if (result.outcome === 'not_found' || !result.deposit) return { outcome: 'not_found' }
  const deposit = toBookingDeposit(result.deposit)
  if (result.outcome === 'paid' && result.booking) return { outcome: 'paid', deposit, booking: toBookingRequest(result.booking) }
  return { outcome: result.outcome === 'late' ? 'late' : 'duplicate', deposit }
}

export async function beginDepositRefund(args: BeginRefundArgs) {
  return firstDeposit(
    await rpcDeposits('begin_booking_deposit_refund', {
      p_deposit_id: args.depositId,
      p_restaurant_id: args.restaurantId,
      p_from: args.from,
      p_reason: args.reason,
      p_booking_statuses: [...args.bookingStatuses],
      p_actor_kind: actorKind(args.actor),
      p_actor_user: actorUser(args.actor),
      p_at: args.at.toISOString(),
    })
  )
}

export async function finishDepositRefund(args: FinishRefundArgs) {
  // BOOK-017 R1 (F1/F5): a failure read from the provider is settled with its reason in one transaction.
  if (args.failure && args.outcome === 'refund_failed' && args.refundRef) {
    return firstDeposit(
      await rpcDeposits('finish_booking_deposit_refund_with_failure', {
        p_deposit_id: args.depositId,
        p_attempt: args.attempt,
        p_refund_ref: args.refundRef,
        p_actor_kind: args.actor,
        p_failure_reason: args.failure,
      })
    )
  }
  return firstDeposit(
    await rpcDeposits('finish_booking_deposit_refund', {
      p_deposit_id: args.depositId,
      p_attempt: args.attempt,
      p_outcome: args.outcome,
      p_refund_ref: args.refundRef,
      p_actor_kind: args.actor,
    })
  )
}

/** Review finding 2: notes the refund id for its attempt (booking_deposit_refund_attempts), under the deposit row lock. */
export async function recordDepositRefundRef(args: { depositId: string; attempt: number; refundRef: string }): Promise<void> {
  const { error } = await createServerSupabaseClient().rpc('record_booking_deposit_refund_ref', {
    p_deposit_id: args.depositId,
    p_attempt: args.attempt,
    p_refund_ref: args.refundRef,
  })
  if (error) throw new Error(`recordDepositRefundRef: ${error.message}`)
}

/** Review finding 1b: refunds claimed but never issued, by the database clock. */
export async function listStalledDepositRefunds(limit: number, olderThanMs: number) {
  return rpcDeposits('stalled_booking_deposit_refunds', { p_limit: limit, p_older_than_seconds: Math.ceil(olderThanMs / 1000) })
}

interface PendingRefundRow {
  deposit_row: DepositRow
  attempt_no: number
  attempt_ref: string
}

/** W6f F2: pending refunds with a recorded id, unchanged at the provider for longer than `olderThanMs` (database clock). */
export async function listPendingDepositRefunds(limit: number, olderThanMs: number): Promise<PendingRefundToReread[]> {
  const { data, error } = await createServerSupabaseClient().rpc('pending_booking_deposit_refunds', {
    p_limit: limit,
    p_older_than_seconds: Math.ceil(olderThanMs / 1000),
  })
  if (error) throw new Error(`pending_booking_deposit_refunds: ${error.message}`)
  return ((data ?? []) as PendingRefundRow[]).map((r) => ({ deposit: toBookingDeposit(r.deposit_row), attempt: r.attempt_no, refundRef: r.attempt_ref }))
}

/** W6-fix F4: the attempt a refund id was recorded for (booking_deposit_refund_attempts), or null. */
export async function findDepositRefundAttempt(args: { depositId: string; refundRef: string }): Promise<number | null> {
  const { data, error } = await createServerSupabaseClient().rpc('booking_deposit_refund_attempt_of', {
    p_deposit_id: args.depositId,
    p_refund_ref: args.refundRef,
  })
  if (error?.code === '22P02') return null
  if (error) throw new Error(`findDepositRefundAttempt: ${error.message}`)
  return typeof data === 'number' ? data : null
}

/** W6d r2: what the provider has for the payment, adopted for the current attempt instead of a new refund call. */
export async function adoptProviderDepositRefunds(args: { depositId: string; attempt: number; refunds: readonly ProviderRefund[] }) {
  return firstDeposit(
    await rpcDeposits('adopt_booking_deposit_provider_refunds', {
      p_deposit_id: args.depositId,
      p_attempt: args.attempt,
      p_refunds: args.refunds.map((r) => ({ ref: r.refundRef, status: r.status, amount_minor: r.amount.amountMinor, currency: r.amount.currency })),
    })
  )
}

/** W6-fix F7: a paid deposit refunded outside the app -> refunded (provider_dashboard). */
export async function settleProviderRefundedDeposit(args: { depositId: string }) {
  return firstDeposit(await rpcDeposits('settle_provider_refunded_booking_deposit', { p_deposit_id: args.depositId }))
}

/** W6-fix F2: late-payment refunds due for a new attempt, claimed under the row lock by the database clock. */
export async function claimLateDepositRefundRetries(args: { limit: number; maxAttempts: number; baseMs: number; factor: number }) {
  return rpcDeposits('claim_late_booking_deposit_refund_retries', {
    p_limit: args.limit,
    p_max_attempts: args.maxAttempts,
    p_base_seconds: Math.ceil(args.baseMs / 1000),
    p_factor: args.factor,
  })
}

export async function keepDeposit(args: KeepDepositArgs) {
  return firstDeposit(
    await rpcDeposits('keep_booking_deposit', {
      p_deposit_id: args.depositId,
      p_restaurant_id: args.restaurantId,
      p_booking_statuses: [...args.bookingStatuses],
      p_actor_user: args.actorUserId,
      p_at: args.at.toISOString(),
    })
  )
}

/** BOOK-017 (R70): a failed refund's reason, as the provider's read gave it (098 note_booking_deposit_refund_failure). */
export async function noteDepositRefundFailure(args: { depositId: string; refundRef: string; failure: ProviderRefundFailure }): Promise<void> {
  const { error } = await createServerSupabaseClient().rpc('note_booking_deposit_refund_failure', {
    p_deposit_id: args.depositId,
    p_refund_ref: args.refundRef,
    p_failure_reason: args.failure,
  })
  if (error) throw new Error(`note_booking_deposit_refund_failure: ${error.message}`)
}

/** BOOK-017 (R67, R68, R69): refund_failed -> refunded_elsewhere, scoped by restaurant, the staff user on the event. */
export async function markDepositRefundedElsewhere(args: MarkRefundedElsewhereArgs) {
  return firstDeposit(
    await rpcDeposits('mark_booking_deposit_refunded_elsewhere', {
      p_deposit_id: args.depositId,
      p_restaurant_id: args.restaurantId,
      p_actor_user: args.actorUserId,
    })
  )
}

const HAND_REFUND_COLUMNS =
  'id, booking_id, status, refund_reason, refund_attempts, refund_card_unavailable, amount_minor, currency, paid_at, booking_requests(status, name, phone, booking_date, booking_time)'

interface HandRefundRow {
  id: string
  booking_id: string
  status: BookingDeposit['status']
  refund_reason: BookingDeposit['refundReason']
  refund_attempts: number
  refund_card_unavailable: boolean
  amount_minor: number
  currency: string
  paid_at: string | null
  /** To-one (booking_id is NOT NULL and references booking_requests). */
  booking_requests: { status: BookingStatus; name: string | null; phone: string | null; booking_date: string; booking_time: string }
}

/**
 * BOOK-018 (spec AC-1, AC-3, AC-4): late-payment deposits nothing will refund automatically (card
 * unavailable, or the sweep's last attempt failed), of ONE restaurant (a filter of the query, R67),
 * whatever the booking status. A late payment the sweep still retries is not listed.
 */
export async function listHandRefundDeposits(restaurantId: string): Promise<HandRefundDeposit[]> {
  const { data, error } = await createServerSupabaseClient()
    .from('booking_deposits')
    .select(HAND_REFUND_COLUMNS)
    .eq('restaurant_id', restaurantId)
    .eq('status', 'refund_failed')
    .eq('refund_reason', 'late_payment')
    .or(`refund_card_unavailable.eq.true,refund_attempts.gte.${LATE_REFUND_MAX_ATTEMPTS}`)
    .order('paid_at', { ascending: true })
  if (error) throw new Error(`listHandRefundDeposits: ${error.message}`)
  return ((data ?? []) as unknown as HandRefundRow[]).flatMap((r) => {
    const reason = handRefundReasonOf({
      status: r.status, refundReason: r.refund_reason, refundAttempts: r.refund_attempts, cardUnavailable: r.refund_card_unavailable,
    })
    if (!reason) return []
    return [{
      depositId: r.id,
      bookingId: r.booking_id,
      bookingStatus: r.booking_requests.status,
      name: r.booking_requests.name,
      phone: r.booking_requests.phone,
      amount: { amountMinor: r.amount_minor, currency: r.currency },
      bookingDate: r.booking_requests.booking_date,
      bookingTime: r.booking_requests.booking_time.slice(0, 5),
      paidAt: r.paid_at,
      reason,
    }]
  })
}

export const handRefundDepositReader: HandRefundDepositReader = { listHandRefunds: listHandRefundDeposits }

interface InsertWithDepositRow {
  ok: boolean
  row?: BookingRow
  deposit?: DepositRow
  refusal?: Extract<InsertWithDepositResult, { ok: false }>['refusal']
}

/** Spec AC-5 / R54 / R55: booking (awaiting_deposit) + deposit + seat check + per-phone cap, one transaction. */
export async function insertBookingWithDeposit(
  request: NewBookingRequest,
  check: RoomCheck,
  hold: NewDepositHold,
  maxPending: number | null
): Promise<InsertWithDepositResult> {
  const { data, error } = await createServerSupabaseClient().rpc('insert_booking_request_if_room', {
    p_row: bookingInsertRow(request),
    p_period_key: check.periodKey,
    p_period_first: check.periodFirst,
    p_period_last: check.periodLast,
    p_slot_limit: check.perSlot,
    p_meal_limit: check.perMeal,
    p_table_minutes: check.tableMinutes,
    p_status: 'awaiting_deposit',
    p_deposit: depositInsertRow(hold),
    p_max_pending: maxPending,
  })
  if (error || !data) throw new Error(`insertBookingWithDeposit: ${error?.message ?? 'no result'}`)
  const result = data as InsertWithDepositRow
  if (!result.ok || !result.row || !result.deposit) return { ok: false, refusal: result.refusal ?? { kind: 'pending_cap' } }
  return { ok: true, booking: toBookingRequest(result.row), deposit: toBookingDeposit(result.deposit) }
}

export const bookingDepositStore: BookingDepositStore = {
  findBySession: findDepositBySession,
  findByPaymentRef: findDepositByPaymentRef,
  findByLinkTokenHash: findDepositByLinkTokenHash,
  findByBookingForRestaurant: findDepositByBookingForRestaurant,
  attachSession: attachDepositSession,
  abandon: abandonDeposit,
  markPaid: markDepositPaid,
  lapseExpired: lapseExpiredDeposits,
  beginRefund: beginDepositRefund,
  finishRefund: finishDepositRefund,
  recordRefundRef: recordDepositRefundRef,
  adoptProviderRefunds: adoptProviderDepositRefunds,
  listStalledRefunds: listStalledDepositRefunds,
  listPendingRefunds: listPendingDepositRefunds,
  refundAttemptOf: findDepositRefundAttempt,
  settleProviderRefund: settleProviderRefundedDeposit,
  claimLateRefundRetries: claimLateDepositRefundRetries,
  keep: keepDeposit,
  noteRefundFailure: noteDepositRefundFailure,
  markRefundedElsewhere: markDepositRefundedElsewhere,
}

export const depositBookingWriter: DepositBookingWriter = { insertWithDeposit: insertBookingWithDeposit }

/**
 * BOOK-021 (R78): one query, stopped at the first row: is any deposit, of any
 * restaurant, still in a status a provider event or a staff action can move?
 */
export async function hasNonFinalDeposit(): Promise<boolean> {
  const { data, error } = await createServerSupabaseClient()
    .from('booking_deposits')
    .select('id')
    .in('status', [...NON_FINAL_DEPOSIT_STATUSES])
    .limit(1)
  if (error) throw new Error(`hasNonFinalDeposit: ${error.message}`)
  return (data ?? []).length > 0
}

export const depositActivityReader: DepositActivityReader = { hasNonFinal: hasNonFinalDeposit }
