/**
 * BOOK-017 (R67, R68, R69): "Refunded another way" on a deposit the provider
 * could not refund (refund_failed), after staff refunded the guest themselves.
 * Terminal; the staff user and time recorded. Same auth and answers as
 * /deposit/keep: 200 {deposit}; 404 foreign or unknown id; 409 {status} when
 * the deposit is not refund_failed. No provider call.
 */
import { markDepositRefundedElsewhere } from '@/application/payments/deposit-decisions'
import { depositDecisionDeps } from '@/application/payments/payment-deps'
import { handleDepositMove } from '../../../deposit-response'

export function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleDepositMove(
    params,
    (ctx, bookingId) => markDepositRefundedElsewhere(depositDecisionDeps(), { restaurantId: ctx.restaurantId, bookingId, actorUserId: ctx.userId }),
    'mark deposit refunded another way'
  )
}
