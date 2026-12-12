import type { PosTerms } from '@/domain/eats365/pos-terms'

export interface Reward {
  id: string
  restaurantId: string
  name: string
  pointsCost: number
  discountType: 'percentage' | 'fixed_amount'
  discountValue: number
  couponExpiryDays: number
  isActive: boolean
  sortOrder: number
  /** EATS-003: the Eats365 till terms each minted coupon gets; absent = none. */
  posTerms?: PosTerms
}
