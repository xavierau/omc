/**
 * BOOK-014 (spec AC-12, AC-13; threat R56, R58, R60): what staff (and the
 * decline path) do with a paid deposit. W4 adds the routes (/deposit/refund,
 * /deposit/keep, /deposit/link) and wires decline; these are the use cases.
 *
 * Every lookup and move is scoped by restaurant in the query (R58): a foreign
 * booking id is `not_found` and no provider call is made. Each move is one
 * CAS: only the caller that wins paid -> refund_pending calls the provider
 * (R56); Refund after Keep, Keep after Refund and a second Refund are
 * `conflict` (409). Every move writes its deposit_events row with the staff
 * user (R60, in the SQL).
 *
 * BOOK-017 (R67, R68, R69): "Refunded another way" closes a refund the
 * provider failed (refund_failed -> refunded_elsewhere) once staff refunded
 * the guest themselves; no provider call and no diner message.
 *
 * BOOK-018 (spec AC-1..AC-4): the late-payment deposits whose refund failed on
 * a closed card, listed for staff (their bookings lapsed, so no row shows
 * them); each is closed with the same move.
 */
import {
  KEEPABLE_BOOKING_STATUSES,
  REFUNDABLE_BOOKING_STATUSES,
  type BookingDeposit,
  type DepositStatus,
} from '@/domain/entities/booking-deposit'
import type { BookingDepositStore, HandRefundDeposit, HandRefundDepositReader } from '@/domain/ports/booking-deposit'
import { issueRefund, issueRefundOnce, type IssueRefundDeps } from './issue-refund'
import { isAllowedRedirect } from './resolve-payment-link'

export interface DepositDecisionDeps extends IssueRefundDeps {
  deposits: Pick<
    BookingDepositStore,
    | 'findByBookingForRestaurant'
    | 'beginRefund'
    | 'finishRefund'
    | 'recordRefundRef'
    | 'adoptProviderRefunds'
    | 'noteRefundFailure'
    | 'keep'
    | 'markRefundedElsewhere'
  >
  now: () => Date
}

export interface DepositDecisionInput {
  restaurantId: string
  bookingId: string
  actorUserId: string
}

export type DepositDecisionResult =
  | { ok: true; deposit: BookingDeposit }
  | { ok: false; reason: 'not_found' }
  /** Nothing changed: the deposit (or its booking) is not in a state that allows this; `status` is what it is now. */
  | { ok: false; reason: 'conflict'; status: DepositStatus }

async function withDeposit(
  deps: DepositDecisionDeps,
  input: DepositDecisionInput,
  move: (deposit: BookingDeposit) => Promise<BookingDeposit | null>
): Promise<DepositDecisionResult> {
  const deposit = await deps.deposits.findByBookingForRestaurant(input.restaurantId, input.bookingId)
  if (!deposit) return { ok: false, reason: 'not_found' }
  const moved = await move(deposit)
  if (!moved) {
    const now = await deps.deposits.findByBookingForRestaurant(input.restaurantId, input.bookingId)
    return { ok: false, reason: 'conflict', status: now?.status ?? deposit.status }
  }
  return { ok: true, deposit: moved }
}

/**
 * Full refund of a paid deposit. `reason` 'declined' = the decline path (spec
 * AC-12), 'staff' = the Refund action on a cancelled / no-show booking (AC-13).
 */
export async function refundDeposit(
  deps: DepositDecisionDeps,
  input: DepositDecisionInput & { reason: 'declined' | 'staff' }
): Promise<DepositDecisionResult> {
  return withDeposit(deps, input, async (deposit) => {
    const begun = await deps.deposits.beginRefund({
      depositId: deposit.id,
      restaurantId: input.restaurantId,
      from: 'paid',
      reason: input.reason,
      bookingStatuses: REFUNDABLE_BOOKING_STATUSES,
      actor: { kind: 'user', userId: input.actorUserId },
      at: deps.now(),
    })
    return begun ? issueRefund(deps, begun) : null
  })
}

/**
 * Retry after refund_failed: a new attempt, so a new idempotency key (R56). W6d r2: when the provider
 * already has a refund pending for the payment, none is created and the Retry answers conflict (409)
 * with the deposit now refund_pending; one that already succeeded ends the deposit refunded.
 * BOOK-017 R1 (review F8): a closed card (refundFailure card_unavailable) is conflict with the
 * current status: no new attempt and no provider call (the provider refuses every new refund).
 */
export async function retryDepositRefund(deps: DepositDecisionDeps, input: DepositDecisionInput): Promise<DepositDecisionResult> {
  return withDeposit(deps, input, async (deposit) => {
    if (deposit.refundFailure === 'card_unavailable') return null
    const begun = await deps.deposits.beginRefund({
      depositId: deposit.id,
      restaurantId: input.restaurantId,
      from: 'refund_failed',
      reason: 'staff',
      bookingStatuses: [],
      actor: { kind: 'user', userId: input.actorUserId },
      at: deps.now(),
    })
    if (!begun) return null
    const issued = await issueRefundOnce(deps, begun)
    return issued.adopted && issued.deposit.status !== 'refunded' ? null : issued.deposit
  })
}

/** Keep: terminal; records who and when (spec AC-13). */
export async function keepDeposit(deps: DepositDecisionDeps, input: DepositDecisionInput): Promise<DepositDecisionResult> {
  return withDeposit(deps, input, (deposit) =>
    deps.deposits.keep({
      depositId: deposit.id,
      restaurantId: input.restaurantId,
      bookingStatuses: KEEPABLE_BOOKING_STATUSES,
      actorUserId: input.actorUserId,
      at: deps.now(),
    })
  )
}

/**
 * BOOK-017: staff refunded the guest another way (the provider failed the refund, e.g. a closed
 * card); terminal. The staff user and time are on the deposit_events row (R69). Any status but
 * refund_failed is `conflict` with the status it is in now.
 */
export async function markDepositRefundedElsewhere(deps: DepositDecisionDeps, input: DepositDecisionInput): Promise<DepositDecisionResult> {
  return withDeposit(deps, input, (deposit) =>
    deps.deposits.markRefundedElsewhere({ depositId: deposit.id, restaurantId: input.restaurantId, actorUserId: input.actorUserId })
  )
}

/** BOOK-018: what staff owe back by hand, for the session's restaurant only (R67, spec AC-3). */
export function listHandRefunds(deps: { deposits: HandRefundDepositReader }, input: { restaurantId: string }): Promise<HandRefundDeposit[]> {
  return deps.deposits.listHandRefunds(input.restaurantId)
}

export interface StaffDepositLinkDeps {
  deposits: Pick<BookingDepositStore, 'findByBookingForRestaurant'>
  registry: IssueRefundDeps['registry']
  /** The staff-visible booking (scoped by restaurant, R58). */
  findBooking(id: string, restaurantId: string): Promise<{ status: string; source: string } | null>
}

export type StaffDepositLinkResult = { ok: true; url: string } | { ok: false; reason: 'not_found' | 'conflict' }

/**
 * BOOK-014 W4 (spec UI states, AC-11): "Copy link" on a staff booking still
 * awaiting its deposit. The /p token is stored as a hash only (R62), so after
 * create the link staff can copy is the hosted payment page the /p link
 * redirects to: the stored session URL, given only while the hold is open,
 * only for a staff-made booking of this restaurant, and only when it is https
 * on a host the deposit's provider allows (as GET /p checks).
 */
export async function staffDepositLink(deps: StaffDepositLinkDeps, input: { restaurantId: string; bookingId: string }): Promise<StaffDepositLinkResult> {
  const booking = await deps.findBooking(input.bookingId, input.restaurantId)
  if (!booking) return { ok: false, reason: 'not_found' }
  const deposit = await deps.deposits.findByBookingForRestaurant(input.restaurantId, input.bookingId)
  if (!deposit) return { ok: false, reason: 'not_found' }
  if (booking.source !== 'staff' || booking.status !== 'awaiting_deposit' || deposit.status !== 'awaiting' || !deposit.sessionUrl) {
    return { ok: false, reason: 'conflict' }
  }
  let hosts: readonly string[] = []
  try {
    hosts = deps.registry.get(deposit.providerCode).allowedRedirectHosts
  } catch {
    return { ok: false, reason: 'conflict' }
  }
  return isAllowedRedirect(deposit.sessionUrl, hosts) ? { ok: true, url: deposit.sessionUrl } : { ok: false, reason: 'conflict' }
}
