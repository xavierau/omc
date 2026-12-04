import { z } from 'zod'
import { MAX_FINAL_PRICE } from '@/domain/eats365/points'

// EATS-001: request bodies of the Eats365 Third-Party CRM API 20250410
// (docs.eats365pos.net/yaml/api.yaml, tags third-party-crm-member /
// -transaction / -coupon). Parsed once at the route; unknown keys are kept in
// the transaction payloads (stored as raw_payload) and ignored elsewhere (R8).

const id = z.string().trim().min(1).max(200)

/** R8: finite, >= 0 and <= 100,000. */
const finalPrice = z.number().finite().min(0).max(MAX_FINAL_PRICE)

/** A refund's final_price may be negative (the spec types it double with no sign rule, review H3); the RPC uses its absolute value. */
const refundPrice = z.number().finite().min(-MAX_FINAL_PRICE).max(MAX_FINAL_PRICE)

/** Optional member_id: absent, null, empty or whitespace all mean "no member" (a guest order, review H7). */
const memberId = z.string().trim().max(200).nullish().transform((v) => v || null)

/** r7: an empty or whitespace identifier is a lookup that finds no one (1000), not a bad request. */
export const MemberQueryRequest = z.object({
  identifier_type: z.enum(['phone_number', 'member_id']),
  identifier: z.string().trim().max(200),
})

/**
 * r8: request_token is optional (the YAML's /coupon/redeem schema requires no field). Absent, null,
 * empty or blank = no token: the redeem is still atomic but has no idempotent replay.
 */
const requestToken = z.string().trim().max(200).nullish().transform((v) => v || null)

export const CouponRedeemRequest = z.object({
  member_id: id,
  coupon_id: id,
  request_token: requestToken,
})

export const CouponRollbackRequest = z.object({
  member_id: memberId,
  reference_id: id,
})

export const TransactionCloseRequest = z.object({
  member_id: memberId,
  order: z.looseObject({ reference_id: id, final_price: finalPrice }),
})

export const TransactionVoidRequest = z.object({
  member_id: memberId,
  reference_id: id,
})

export const TransactionRefundRequest = z.object({
  member_id: memberId,
  order: z.looseObject({ reference_id: id, target_reference_id: id, final_price: refundPrice }),
})

export type MemberQueryRequest = z.infer<typeof MemberQueryRequest>
export type CouponRedeemRequest = z.infer<typeof CouponRedeemRequest>
export type CouponRollbackRequest = z.infer<typeof CouponRollbackRequest>
export type TransactionCloseRequest = z.infer<typeof TransactionCloseRequest>
export type TransactionVoidRequest = z.infer<typeof TransactionVoidRequest>
export type TransactionRefundRequest = z.infer<typeof TransactionRefundRequest>
