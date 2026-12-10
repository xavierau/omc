import { describe, it, expect } from 'vitest'
import { hasEats365Offer, toEats365Coupon } from '../coupon-offer'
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

describe('EATS-007: a reward coupon shows the reward name at the till', () => {
  const reward = (over: Partial<Coupon> = {}) =>
    coupon({ type: 'reward', discountType: 'percentage', discountValue: 10, ...over })

  it('reward coupon, no title -> the reward name stored in description', () => {
    expect(toEats365Coupon(reward({ description: 'Free coffee' })).name).toEqual({ default: 'Free coffee' })
  })

  it('reward coupon with a title -> the title wins', () => {
    expect(toEats365Coupon(reward({ title: 'Birthday treat', description: 'Free coffee' })).name.default)
      .toBe('Birthday treat')
  })

  it('reward coupon with a blank description -> the discount fallback', () => {
    expect(toEats365Coupon(reward({ description: '   ' })).name.default).toBe('10% off')
  })

  it('reward coupon with a POS discount code and a name -> the reward name', () => {
    expect(toEats365Coupon(reward({ description: 'Free coffee', posDiscountCode: 'ref_id' })).name.default)
      .toBe('Free coffee')
  })

  it('non-reward coupon ignores description: percentage -> "10% off", store code -> "Store discount"', () => {
    expect(toEats365Coupon(coupon({ discountType: 'percentage', discountValue: 10, description: 'Lunch deal' })).name.default)
      .toBe('10% off')
    expect(toEats365Coupon(coupon({ posDiscountCode: 'ref_id', description: 'Lunch deal' })).name.default)
      .toBe('Store discount ref_id')
  })
})

describe('r10 (owner 1a): a stored POS offer / condition list is returned as stored', () => {
  const offers = [{ offer_type: 3 as const, discount_percentage: 25, product_code_list: ['000001'] }]
  const conditions = [{ condition_type: 3 as const, quantity: 5 }]

  it('stored offers replace the derived ones; stored conditions become condition_list', () => {
    const out = toEats365Coupon(coupon({ discountType: 'percentage', discountValue: 10 }), { offers, conditions })
    expect(out.offer_list).toEqual(offers)
    expect(out.condition_list).toEqual(conditions)
  })

  it('stored offers without conditions -> condition_list []', () => {
    const out = toEats365Coupon(coupon(), { offers, conditions: null })
    expect(out.offer_list).toEqual(offers)
    expect(out.condition_list).toEqual([])
  })

  it('stored conditions only -> derived offers kept, conditions returned', () => {
    const out = toEats365Coupon(coupon({ discountType: 'fixed_amount', discountValue: 25 }), { offers: null, conditions: [{ condition_type: 2, total_price: 100 }] })
    expect(out.offer_list).toEqual([{ offer_type: 2, discount_amount: 25 }])
    expect(out.condition_list).toEqual([{ condition_type: 2, total_price: 100 }])
  })

  it('a free-item coupon with no discount of its own can be applied at the till', () => {
    const free = coupon({ title: 'Free item' })
    expect(hasEats365Offer(free)).toBe(false)
    expect(hasEats365Offer(free, { offers: [{ offer_type: 5, product_code_list: ['000001'] }], conditions: null })).toBe(true)
  })
})
