import { Coupon } from '@/domain/entities/coupon'
import { isValidCouponCode } from '@/domain/value-objects/coupon-code'
import { createCoupon, CreateCouponParams } from '@/infrastructure/supabase/repositories/coupon-repository'
import { parsePosTermsInput } from '@/application/eats365-crm/pos-terms'
import { findMemberByIdAndRestaurant } from '@/infrastructure/supabase/repositories/member-repository'

export interface CreateCouponInput {
  restaurantId: string
  type: Coupon['type']
  code: string
  memberId?: string | null
  expiresAt?: string | null
  discountType?: Coupon['discountType']
  discountValue?: number | null
  maxUses?: number | null
  description?: string | null
  /** EATS-003: Eats365 till terms as sent by the form; validated here (R2). */
  posTerms?: unknown
}

export type CreateCouponResult =
  | { success: true; coupon: Coupon }
  | { success: false; message: string }

export async function createCouponUseCase(
  input: CreateCouponInput
): Promise<CreateCouponResult> {
  if (!isValidCouponCode(input.code)) {
    return { success: false, message: 'Invalid coupon code format. Use 3-20 alphanumeric characters.' }
  }

  if (input.discountValue !== undefined && input.discountValue !== null && input.discountValue < 0) {
    return { success: false, message: 'Discount value must be non-negative.' }
  }

  if (input.maxUses !== undefined && input.maxUses !== null && input.maxUses < 1) {
    return { success: false, message: 'Max uses must be at least 1.' }
  }

  const posTerms = input.posTerms === undefined ? null : parsePosTermsInput(input.posTerms)
  if (posTerms && !posTerms.ok) return { success: false, message: posTerms.message }

  // A member outside the caller's restaurant reads the same as a missing one.
  if (input.memberId && !(await findMemberByIdAndRestaurant(input.restaurantId, input.memberId))) {
    return { success: false, message: 'Member not found.' }
  }

  const params: CreateCouponParams = {
    restaurantId: input.restaurantId,
    type: input.type,
    code: input.code.toUpperCase(),
    memberId: input.memberId,
    expiresAt: input.expiresAt,
    discountType: input.discountType,
    discountValue: input.discountValue,
    maxUses: input.maxUses,
    description: input.description,
    ...(posTerms ? { posTerms: posTerms.terms } : {}),
  }

  const coupon = await createCoupon(params)
  return { success: true, coupon }
}
