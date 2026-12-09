import { redeemCouponForPos, rollbackCouponForPos } from '@/infrastructure/supabase/repositories/eats365-pos-rpc-repository'
import { emitEvent } from '@/application/emit-event'
import { Eats365Code } from '@/domain/eats365/message-codes'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import type { CouponRedeemRequest, CouponRollbackRequest } from './contract'
import { isOurId } from './ids'
import { afterCommit } from './after-commit'

// EATS-001 spec AC-5..AC-7, threat R10 R11: redeem and roll back a member's
// coupon from the till. The RPCs do the writes atomically; this maps outcomes
// to Eats365 message codes and emits the same redeem event a staff scan does
// (after the commit, so its failure never fails the redeem: review G4).

export type RedeemResponse =
  | { reference_id: string; message_code: 0 }
  | { message_code: 2000 | 2001; message: string }
  | { message_code: 2005; error_message: string }

export type RollbackResponse = { message_code: 0 | 2000 | 2002; message: string }

const NOT_FOUND = { message_code: Eats365Code.COUPON_NOT_EXIST, message: 'Coupon is not exist' } as const

const CUSTOM_ERRORS = {
  expired: 'This coupon has expired.',
  inactive: 'This coupon is no longer active.',
  unsupported: 'This coupon cannot be applied at the till.',
  token_mismatch: 'This request_token was already used for another coupon.',
} as const

export async function redeemEats365Coupon(req: CouponRedeemRequest, integration: PosIntegration): Promise<RedeemResponse> {
  if (!isOurId(req.member_id) || !isOurId(req.coupon_id)) return NOT_FOUND
  const scope = { integrationId: integration.id, restaurantId: integration.restaurantId }
  const out = await redeemCouponForPos(scope, {
    memberId: req.member_id, couponId: req.coupon_id, requestToken: req.request_token,
  })
  switch (out.outcome) {
    case 'redeemed':
      await afterCommit({ route: 'coupon/redeem', sid: integration.id }, 'redeem event', () => emitEvent({
        restaurantId: integration.restaurantId, memberId: req.member_id, type: 'redeem', source: 'eats365',
        dataJson: { coupon_code: out.coupon_code, coupon_type: out.coupon_type, reference_id: out.reference_id, source: 'eats365' },
      }))
      return { reference_id: out.reference_id, message_code: Eats365Code.OK }
    case 'replay':
      return { reference_id: out.reference_id, message_code: Eats365Code.OK }
    case 'used':
      return { message_code: Eats365Code.COUPON_REDEEMED, message: 'Coupon is redeemed' }
    case 'not_found':
      return NOT_FOUND
    default:
      return { message_code: Eats365Code.COUPON_CUSTOM_ERROR, error_message: CUSTOM_ERRORS[out.outcome] }
  }
}

export async function rollbackEats365Coupon(
  req: CouponRollbackRequest,
  integration: PosIntegration
): Promise<RollbackResponse> {
  if (!isOurId(req.reference_id)) return NOT_FOUND
  // A given member_id must be the redemption's member (review H6); none of ours is a non-UUID.
  if (req.member_id !== null && !isOurId(req.member_id)) return NOT_FOUND
  const scope = { integrationId: integration.id, restaurantId: integration.restaurantId }
  const out = await rollbackCouponForPos(scope, { referenceId: req.reference_id, memberId: req.member_id })
  if (out === 'rolled_back') return { message_code: Eats365Code.OK, message: 'Normal' }
  if (out === 'already_rolled_back') return { message_code: Eats365Code.COUPON_ROLLED_BACK, message: 'Coupon rollbacked' }
  return NOT_FOUND
}
