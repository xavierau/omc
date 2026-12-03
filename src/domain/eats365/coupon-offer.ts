import type { Coupon } from '@/domain/entities/coupon'

// EATS-001 spec AC-3: one of our coupons as an entry of the Eats365
// `member.coupon_list` (API 20250410, /member/query response). Only whole-bill
// offers (types 1 and 2) and the store-defined discount (row IX) are mapped;
// item offers 3-6 and conditions are out of scope.

export const OFFER_PERCENTAGE_WHOLE_BILL = 1
export const OFFER_AMOUNT_WHOLE_BILL = 2

export type Eats365Offer =
  | { offer_type: typeof OFFER_PERCENTAGE_WHOLE_BILL; discount_percentage: number }
  | { offer_type: typeof OFFER_AMOUNT_WHOLE_BILL; discount_amount: number }

export interface Eats365Coupon {
  coupon_id: string
  name: { default: string }
  offer_list: Eats365Offer[]
  condition_list: []
  is_dine_in_supported: true
  is_pick_up_supported: true
  is_delivery_supported: true
  is_verification_code_supported: false
  is_referring_store_defined_discount: boolean
  discount_code?: string
  has_end_time: boolean
  end_time?: number
  override_end_time?: boolean
}

/**
 * Whether the till can apply this coupon: a POS discount code, or a whole-bill
 * offer (review F4). Mirrors the 'unsupported' check in eats365_redeem_coupon.
 */
export function hasEats365Offer(coupon: Coupon): boolean {
  return Boolean(coupon.posDiscountCode?.trim()) || offersOf(coupon).length > 0
}

export function toEats365Coupon(coupon: Coupon): Eats365Coupon {
  const storeCode = coupon.posDiscountCode?.trim() || null
  const endTime = coupon.expiresAt ? new Date(coupon.expiresAt).getTime() : null
  return {
    coupon_id: coupon.id,
    name: { default: couponName(coupon, storeCode) },
    offer_list: storeCode ? [] : offersOf(coupon),
    condition_list: [],
    is_dine_in_supported: true,
    is_pick_up_supported: true,
    is_delivery_supported: true,
    is_verification_code_supported: false,
    is_referring_store_defined_discount: storeCode !== null,
    ...(storeCode ? { discount_code: storeCode, override_end_time: endTime !== null } : {}),
    has_end_time: endTime !== null,
    ...(endTime !== null ? { end_time: endTime } : {}),
  }
}

function offersOf(coupon: Coupon): Eats365Offer[] {
  const value = coupon.discountValue
  if (value === null || !(value > 0)) return []
  if (coupon.discountType === 'percentage') {
    return [{ offer_type: OFFER_PERCENTAGE_WHOLE_BILL, discount_percentage: value }]
  }
  if (coupon.discountType === 'fixed_amount') {
    return [{ offer_type: OFFER_AMOUNT_WHOLE_BILL, discount_amount: value }]
  }
  return []
}

function couponName(coupon: Coupon, storeCode: string | null): string {
  const title = coupon.title?.trim()
  if (title) return title
  if (storeCode) return `Store discount ${storeCode}`
  if (coupon.discountType === 'percentage' && coupon.discountValue) return `${coupon.discountValue}% off`
  if (coupon.discountType === 'fixed_amount' && coupon.discountValue) return `$${coupon.discountValue} off`
  return `Coupon ${coupon.code}`
}
