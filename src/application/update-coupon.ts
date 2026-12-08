import { Coupon } from '@/domain/entities/coupon'
import { findCouponByIdForRestaurant, updateCouponForRestaurant } from '@/infrastructure/supabase/repositories/coupon-repository'

export interface UpdateCouponInput {
  id: string
  restaurantId: string
  description?: string | null
  discountType?: Coupon['discountType']
  discountValue?: number | null
  maxUses?: number | null
  expiresAt?: string | null
  isActive?: boolean
}

export type UpdateCouponResult =
  | { success: true; coupon: Coupon }
  | { success: false; reason: 'not_found' | 'invalid'; message: string }

const NOT_FOUND = { success: false, reason: 'not_found', message: 'Coupon not found.' } as const

export async function updateCouponUseCase(
  input: UpdateCouponInput
): Promise<UpdateCouponResult> {
  const existing = await findCouponByIdForRestaurant(input.id, input.restaurantId)
  if (!existing) return NOT_FOUND

  if (input.discountValue !== undefined && input.discountValue !== null && input.discountValue < 0) {
    return { success: false, reason: 'invalid', message: 'Discount value must be non-negative.' }
  }

  if (input.maxUses !== undefined && input.maxUses !== null && input.maxUses < 1) {
    return { success: false, reason: 'invalid', message: 'Max uses must be at least 1.' }
  }

  const { id, restaurantId, ...changes } = input
  const coupon = await updateCouponForRestaurant(id, restaurantId, changes)
  return coupon ? { success: true, coupon } : NOT_FOUND
}
