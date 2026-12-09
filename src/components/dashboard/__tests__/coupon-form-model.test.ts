// EATS-003 r2 (review S1): an edit save must not move the coupon's expiry unless the admin changed
// the date. The form shows the date part only; sending it back would cut the expiry to 00:00 UTC.
import { describe, it, expect } from 'vitest'
import type { CouponListItem } from '@/hooks/use-coupons'
import { couponFormOf, couponRequestBody } from '../coupon-form-model'

const coupon = (over: Partial<CouponListItem> = {}): CouponListItem => ({
  id: 'c1', code: 'H36FLG', type: 'reward', status: 'active', discountType: 'fixed_amount', discountValue: 1,
  maxUses: null, currentUses: 0, isActive: true, expiresAt: '2026-12-31T15:59:59+00:00', description: '$1 off',
  createdAt: '2026-12-01T00:00:00+00:00', ...over,
})

describe('couponRequestBody: edit (S1)', () => {
  it('sends no expiresAt when the date was not changed', () => {
    const loaded = coupon()
    const body = couponRequestBody(couponFormOf(loaded), loaded)

    expect(body).not.toHaveProperty('expiresAt')
    expect(body).toMatchObject({ discountType: 'fixed_amount', discountValue: 1, maxUses: null, description: '$1 off' })
  })

  it('sends the new date when the admin changed it', () => {
    const loaded = coupon()
    const body = couponRequestBody({ ...couponFormOf(loaded), expiresAt: '2027-01-15' }, loaded)

    expect(body).toHaveProperty('expiresAt', '2027-01-15')
  })

  it('sends null when the admin cleared the date', () => {
    const loaded = coupon()
    expect(couponRequestBody({ ...couponFormOf(loaded), expiresAt: '' }, loaded)).toHaveProperty('expiresAt', null)
  })

  it('sends a date set on a coupon that had none', () => {
    const loaded = coupon({ expiresAt: null })
    expect(couponRequestBody({ ...couponFormOf(loaded), expiresAt: '2027-02-01' }, loaded)).toHaveProperty('expiresAt', '2027-02-01')
    expect(couponRequestBody(couponFormOf(loaded), loaded)).not.toHaveProperty('expiresAt')
  })

  it('sends neither type nor code: PATCH ignores them and the dialog shows them read-only', () => {
    const loaded = coupon()
    const body = couponRequestBody({ ...couponFormOf(loaded), type: 'promo', code: 'OTHER' }, loaded)

    expect(body).not.toHaveProperty('type')
    expect(body).not.toHaveProperty('code')
  })
})

describe('couponRequestBody: create', () => {
  it('sends every field, the date as typed', () => {
    const form = { type: 'shared', code: 'WALK5', discountType: 'percentage', discountValue: '20', maxUses: '100', expiresAt: '2027-01-15', description: '' }

    expect(couponRequestBody(form)).toEqual({
      type: 'shared', code: 'WALK5', discountType: 'percentage', discountValue: 20, maxUses: 100, expiresAt: '2027-01-15', description: null,
    })
  })
})
