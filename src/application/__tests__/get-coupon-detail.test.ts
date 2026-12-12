import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Coupon } from '@/domain/entities/coupon'

vi.mock('@/infrastructure/supabase/repositories/coupon-repository', () => ({
  findCouponByIdForRestaurant: vi.fn(),
}))

vi.mock('@/infrastructure/supabase/repositories/coupon-redemption-repository', () => ({
  getRedemptionCount: vi.fn(),
}))

import { getCouponDetailUseCase } from '@/application/get-coupon-detail'
import { findCouponByIdForRestaurant } from '@/infrastructure/supabase/repositories/coupon-repository'
import { getRedemptionCount } from '@/infrastructure/supabase/repositories/coupon-redemption-repository'

function buildCoupon(overrides: Partial<Coupon> = {}): Coupon {
  return {
    id: 'c-1', restaurantId: 'r-1', type: 'promo', code: 'SAVE10',
    status: 'active', memberId: null, expiresAt: null, redeemedAt: null,
    discountType: 'percentage', discountValue: 10, maxUses: null,
    currentUses: 0, isActive: true, isChargeable: true, title: null, description: null,
    campaignId: null, createdAt: '2024-01-01T00:00:00Z',
    ...overrides,
  }
}

describe('getCouponDetailUseCase', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns failure when coupon is not found for the restaurant', async () => {
    vi.mocked(findCouponByIdForRestaurant).mockResolvedValue(null)

    const result = await getCouponDetailUseCase('c-99', 'r-1')

    expect(result).toEqual({ success: false, message: 'Coupon not found.' })
    expect(findCouponByIdForRestaurant).toHaveBeenCalledWith('c-99', 'r-1')
    expect(getRedemptionCount).not.toHaveBeenCalled()
  })

  it('returns coupon with redemption count on happy path', async () => {
    const coupon = buildCoupon()
    vi.mocked(findCouponByIdForRestaurant).mockResolvedValue(coupon)
    vi.mocked(getRedemptionCount).mockResolvedValue(5)

    const result = await getCouponDetailUseCase('c-1', 'r-1')

    expect(result).toEqual({
      success: true,
      data: { coupon, redemptionCount: 5 },
    })
    expect(findCouponByIdForRestaurant).toHaveBeenCalledWith('c-1', 'r-1')
    expect(getRedemptionCount).toHaveBeenCalledWith('c-1')
  })
})
