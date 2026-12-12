import { Coupon } from '@/domain/entities/coupon'
import type { PosTerms } from '@/domain/eats365/pos-terms'
import { posTermsOfRow } from './pos-terms-columns'

export function mapRowToCoupon(row: Record<string, unknown>): Coupon {
  const posTerms = posTermsOfRow(row)
  return {
    id: row.id as string,
    restaurantId: row.restaurant_id as string,
    type: row.type as Coupon['type'],
    code: row.code as string,
    status: row.status as Coupon['status'],
    memberId: (row.member_id as string) ?? null,
    expiresAt: (row.expires_at as string) ?? null,
    redeemedAt: (row.redeemed_at as string) ?? null,
    discountType: (row.discount_type as Coupon['discountType']) ?? null,
    discountValue: row.discount_value ? Number(row.discount_value) : null,
    maxUses: row.max_uses ? Number(row.max_uses) : null,
    currentUses: Number(row.current_uses ?? 0),
    isActive: row.is_active as boolean,
    isChargeable: (row.is_chargeable as boolean | undefined) ?? true,
    title: (row.title as string) ?? null,
    description: (row.description as string) ?? null,
    campaignId: (row.campaign_id as string) ?? null,
    createdAt: row.created_at as string,
    posDiscountCode: (row.pos_discount_code as string | null | undefined) ?? undefined,
    ...(posTerms ? { posTerms } : {}),
  }
}

export interface CreateCouponParams {
  restaurantId: string
  type: Coupon['type']
  code: string
  memberId?: string | null
  expiresAt?: string | null
  discountType?: Coupon['discountType']
  discountValue?: number | null
  maxUses?: number | null
  title?: string | null
  description?: string | null
  campaignId?: string | null
  /**
   * Stamped chargeability. Defaults to true (billable). Caller passes false
   * for coupons created under the welcome campaign or any other non-chargeable
   * flow. The value is STAMPED on the coupon row so that future remaps of
   * the welcome campaign don't retroactively rewrite billing history.
   */
  isChargeable?: boolean
  /**
   * WONB-020 r4 H2: true on every welcome mint (coupons.welcome_offer,
   * migration 090). Omitted/false leaves the column to its DB default.
   */
  welcomeOffer?: boolean
  /** EATS-003: the Eats365 till terms; omitted leaves the three columns NULL. */
  posTerms?: PosTerms
  /** EATS-005: the completed stamp card this reward coupon is for (one coupon per card, migration 108). */
  stampCardId?: string
}

export interface ListCouponsParams {
  restaurantId: string
  page: number
  pageSize: number
  type?: Coupon['type']
  isActive?: boolean
}

export interface ListCouponsResult {
  coupons: Coupon[]
  total: number
}
