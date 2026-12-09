import type { PosTerms } from '@/domain/eats365/pos-terms'

export interface Coupon {
  id: string
  restaurantId: string
  type: 'welcome' | 'promo' | 'reward' | 'shared'
  code: string
  status: 'active' | 'redeemed' | 'expired'
  memberId: string | null
  expiresAt: string | null
  redeemedAt: string | null
  discountType: 'percentage' | 'fixed_amount' | null
  discountValue: number | null
  maxUses: number | null
  currentUses: number
  isActive: boolean
  isChargeable: boolean
  title: string | null
  description: string | null
  campaignId: string | null
  createdAt: string
  /** EATS-001: a POS-defined discount the Eats365 POS applies (coupon row IX). */
  posDiscountCode?: string | null
  /** EATS-003: the stored till terms (code, offers, conditions); present only when any is set. */
  posTerms?: PosTerms
}

export function isSharedCoupon(coupon: Coupon): boolean {
  return coupon.type === 'shared'
}

export function isCouponRedeemable(coupon: Coupon): boolean {
  if (!coupon.isActive) return false
  if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
    return false
  }
  if (coupon.maxUses !== null && coupon.currentUses >= coupon.maxUses) {
    return false
  }
  if (!isSharedCoupon(coupon) && coupon.status !== 'active') {
    return false
  }
  return true
}
