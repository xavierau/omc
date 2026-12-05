import type { CouponListItem } from '@/hooks/use-coupons'

/** The coupon form's fields as the inputs hold them (strings). */
export interface CouponFormState {
  type: string
  code: string
  discountType: string
  discountValue: string
  maxUses: string
  expiresAt: string
  description: string
}

export const INITIAL_COUPON_FORM: CouponFormState = {
  type: 'shared', code: '', discountType: 'none', discountValue: '', maxUses: '', expiresAt: '', description: '',
}

/** The form a coupon opens with in edit mode; the expiry shows its date part only. */
export function couponFormOf(coupon: CouponListItem): CouponFormState {
  return {
    type: coupon.type,
    code: coupon.code,
    discountType: coupon.discountType ?? 'none',
    discountValue: coupon.discountValue?.toString() ?? '',
    maxUses: coupon.maxUses?.toString() ?? '',
    expiresAt: coupon.expiresAt?.slice(0, 10) ?? '',
    description: coupon.description ?? '',
  }
}

/**
 * The POST (create) or PATCH (edit, `loaded` = the coupon being edited) body for the form.
 * EATS-003 r2 (review S1): an edit sends expiresAt only when the date differs from the one the form
 * opened with, because the bare date would cut the stored expiry to 00:00 UTC. It never sends type
 * or code, which PATCH ignores.
 */
export function couponRequestBody(form: CouponFormState, loaded?: CouponListItem | null) {
  const fields = {
    discountType: form.discountType === 'none' ? null : form.discountType,
    discountValue: form.discountType === 'none' ? null : Number(form.discountValue) || null,
    maxUses: form.maxUses ? Number(form.maxUses) : null,
    description: form.description || null,
  }
  const expiresAt = form.expiresAt || null
  if (!loaded) return { type: form.type, code: form.code, ...fields, expiresAt }
  return form.expiresAt === couponFormOf(loaded).expiresAt ? fields : { ...fields, expiresAt }
}
