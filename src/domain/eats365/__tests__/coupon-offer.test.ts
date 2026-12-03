import { describe, it, expect } from 'vitest'
import fc from 'fast-check'
import { toEats365Coupon } from '../coupon-offer'
import { pointsForFinalPrice, MAX_FINAL_PRICE } from '../points'
import type { Coupon } from '@/domain/entities/coupon'

function coupon(over: Partial<Coupon> = {}): Coupon {
  return {
    id: 'c-1', restaurantId: 'r-1', type: 'promo', code: 'ABC123', status: 'active',
    memberId: 'm-1', expiresAt: null, redeemedAt: null, discountType: null, discountValue: null,
    maxUses: null, currentUses: 0, isActive: true, isChargeable: true, title: null,
    description: null, campaignId: null, createdAt: '2026-12-01T00:00:00Z', ...over,
  }
}

describe('toEats365Coupon (spec AC-3, coupon rows I-IV + IX)', () => {
  it('percentage coupon -> offer type 1 with discount_percentage', () => {
    const out = toEats365Coupon(coupon({ discountType: 'percentage', discountValue: 10, title: '10% off lunch' }))
    expect(out.offer_list).toEqual([{ offer_type: 1, discount_percentage: 10 }])
    expect(out.name).toEqual({ default: '10% off lunch' })
    expect(out.is_referring_store_defined_discount).toBe(false)
    expect(out).not.toHaveProperty('discount_code')
  })

  it('fixed_amount coupon -> offer type 2 with discount_amount', () => {
    const out = toEats365Coupon(coupon({ discountType: 'fixed_amount', discountValue: 25 }))
    expect(out.offer_list).toEqual([{ offer_type: 2, discount_amount: 25 }])
    expect(out.name.default).toBe('$25 off')
  })

  it('a POS discount code -> store-defined discount with that code and no own offers', () => {
    const out = toEats365Coupon(coupon({ posDiscountCode: 'ref_id', discountType: 'percentage', discountValue: 5 }))
    expect(out.is_referring_store_defined_discount).toBe(true)
    expect(out.discount_code).toBe('ref_id')
    expect(out.offer_list).toEqual([])
    expect(out.name.default).toBe('Store discount ref_id')
  })

  it('expiry -> has_end_time + end_time in ms; none -> has_end_time false and no end_time', () => {
    const at = '2026-12-31T15:59:59.000Z'
    const withEnd = toEats365Coupon(coupon({ expiresAt: at }))
    expect(withEnd).toMatchObject({ has_end_time: true, end_time: Date.parse(at) })
    const noEnd = toEats365Coupon(coupon())
    expect(noEnd.has_end_time).toBe(false)
    expect(noEnd).not.toHaveProperty('end_time')
  })

  it('every coupon: our id, order modes on, no verification code, no conditions', () => {
    const out = toEats365Coupon(coupon())
    expect(out).toMatchObject({
      coupon_id: 'c-1', condition_list: [], is_dine_in_supported: true, is_pick_up_supported: true,
      is_delivery_supported: true, is_verification_code_supported: false,
    })
    expect(out.name.default).toBe('Coupon ABC123')
  })
})

describe('pointsForFinalPrice (spec AC-8, R8)', () => {
  it('floor(final_price / 10)', () => {
    expect(pointsForFinalPrice(250)).toBe(25)
    expect(pointsForFinalPrice(259.9)).toBe(25)
    expect(pointsForFinalPrice(9.99)).toBe(0)
  })

  it('never negative and never more than the price allows', () => {
    fc.assert(fc.property(fc.double({ min: -1e6, max: MAX_FINAL_PRICE, noNaN: true }), (p) => {
      const pts = pointsForFinalPrice(p)
      return Number.isInteger(pts) && pts >= 0 && pts <= Math.max(0, p / 10)
    }))
    expect(pointsForFinalPrice(Number.NaN)).toBe(0)
    expect(pointsForFinalPrice(Number.POSITIVE_INFINITY)).toBe(0)
  })
})
