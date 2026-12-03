import { createServerSupabaseClient } from '../client'

// EATS-001: thin wrappers over the migration-104 RPCs. Each one is a single
// transaction in Postgres, which is what makes redeem (R10), rollback and the
// void/refund cap (R9) safe under concurrent POS calls.

export interface PosScope {
  integrationId: string
  restaurantId: string
}

export type RedeemOutcome =
  | { outcome: 'redeemed'; reference_id: string; coupon_code: string; coupon_type: string }
  | { outcome: 'replay'; reference_id: string }
  | { outcome: 'not_found' | 'inactive' | 'expired' | 'used' | 'token_mismatch' }

export type RollbackOutcome = 'rolled_back' | 'already_rolled_back' | 'not_found'

export type CloseOutcome =
  | { outcome: 'closed'; transaction_id: string; points: number; balance: number | null }
  | { outcome: 'duplicate' }

export type ReverseOutcome =
  | { outcome: 'reversed'; transaction_id: string; member_id: string | null; points: number; balance: number | null }
  | { outcome: 'duplicate' | 'unknown_target' }

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await createServerSupabaseClient().rpc(name, args)
  if (error) throw new Error(`${name}: ${error.code ?? error.message}`)
  return data as T
}

export function redeemCouponForPos(
  scope: PosScope,
  input: { memberId: string; couponId: string; requestToken: string }
): Promise<RedeemOutcome> {
  return rpc('eats365_redeem_coupon', {
    p_integration_id: scope.integrationId, p_restaurant_id: scope.restaurantId,
    p_member_id: input.memberId, p_coupon_id: input.couponId, p_request_token: input.requestToken,
  })
}

export function rollbackCouponForPos(scope: PosScope, referenceId: string): Promise<RollbackOutcome> {
  return rpc('eats365_rollback_coupon', {
    p_integration_id: scope.integrationId, p_restaurant_id: scope.restaurantId, p_reference_id: referenceId,
  })
}

export function closePosTransaction(
  scope: PosScope,
  input: { memberId: string | null; referenceId: string; amount: number; points: number; payload: unknown }
): Promise<CloseOutcome> {
  return rpc('eats365_close_transaction', {
    p_integration_id: scope.integrationId, p_restaurant_id: scope.restaurantId, p_member_id: input.memberId,
    p_reference_id: input.referenceId, p_amount: input.amount, p_points: input.points, p_payload: input.payload,
  })
}

export function reversePosPoints(
  scope: PosScope,
  input: {
    type: 'void' | 'refund'; externalId: string; targetId: string
    requestedPoints: number; amount: number | null; payload: unknown
  }
): Promise<ReverseOutcome> {
  return rpc('eats365_reverse_points', {
    p_integration_id: scope.integrationId, p_restaurant_id: scope.restaurantId, p_type: input.type,
    p_external_id: input.externalId, p_target_id: input.targetId, p_requested: input.requestedPoints,
    p_amount: input.amount, p_payload: input.payload,
  })
}
