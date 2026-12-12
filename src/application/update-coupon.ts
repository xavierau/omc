import { Coupon } from '@/domain/entities/coupon'
import { findCouponByIdForRestaurant, updateCouponForRestaurant } from '@/infrastructure/supabase/repositories/coupon-repository'
import { parsePosTermsInput } from '@/application/eats365-crm/pos-terms'

export interface UpdateCouponInput {
  id: string
  /** EATS-003 R1: only a coupon of this restaurant is changed. */
  restaurantId: string
  description?: string | null
  discountType?: Coupon['discountType']
  discountValue?: number | null
  maxUses?: number | null
  expiresAt?: string | null
  isActive?: boolean
  /** EATS-003: Eats365 till terms as sent by the form; validated here (R2). undefined = unchanged. */
  posTerms?: unknown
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

  const posTerms = input.posTerms === undefined ? null : parsePosTermsInput(input.posTerms)
  if (posTerms && !posTerms.ok) return { success: false, reason: 'invalid', message: posTerms.message }

  // The raw posTerms input is replaced by its parsed terms; undefined fields stay unchanged.
  const { id, restaurantId, ...rest } = input
  const changes = Object.fromEntries(Object.entries(rest).filter(([k, v]) => k !== 'posTerms' && v !== undefined))
  const coupon = await updateCouponForRestaurant(id, restaurantId, { ...changes, ...(posTerms ? { posTerms: posTerms.terms } : {}) })
  return coupon ? { success: true, coupon } : NOT_FOUND
}
