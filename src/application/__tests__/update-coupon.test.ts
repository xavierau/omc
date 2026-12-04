import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Coupon } from '@/domain/entities/coupon'

vi.mock('@/infrastructure/supabase/repositories/coupon-repository', () => ({
  findCouponByIdForRestaurant: vi.fn(),
  updateCouponForRestaurant: vi.fn(),
}))

import { updateCouponUseCase } from '@/application/update-coupon'
import {
  findCouponByIdForRestaurant,
  updateCouponForRestaurant,
} from '@/infrastructure/supabase/repositories/coupon-repository'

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

describe('updateCouponUseCase', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('returns not_found when the coupon is not the restaurant\'s', async () => {
    vi.mocked(findCouponByIdForRestaurant).mockResolvedValue(null)

    const result = await updateCouponUseCase({ id: 'c-99', restaurantId: 'r-1' })

    expect(result).toEqual({ success: false, reason: 'not_found', message: 'Coupon not found.' })
    expect(findCouponByIdForRestaurant).toHaveBeenCalledWith('c-99', 'r-1')
    expect(updateCouponForRestaurant).not.toHaveBeenCalled()
  })

  it('returns not_found when the scoped update matches no row', async () => {
    vi.mocked(findCouponByIdForRestaurant).mockResolvedValue(buildCoupon())
    vi.mocked(updateCouponForRestaurant).mockResolvedValue(null)

    const result = await updateCouponUseCase({ id: 'c-1', restaurantId: 'r-1', isActive: false })

    expect(result).toEqual({ success: false, reason: 'not_found', message: 'Coupon not found.' })
  })

  it('returns failure when discount value is negative', async () => {
    vi.mocked(findCouponByIdForRestaurant).mockResolvedValue(buildCoupon())

    const result = await updateCouponUseCase({
      id: 'c-1',
      restaurantId: 'r-1',
      discountValue: -1,
    })

    expect(result).toEqual({
      success: false,
      reason: 'invalid',
      message: 'Discount value must be non-negative.',
    })
    expect(updateCouponForRestaurant).not.toHaveBeenCalled()
  })

  it('returns failure when max uses is less than 1', async () => {
    vi.mocked(findCouponByIdForRestaurant).mockResolvedValue(buildCoupon())

    const result = await updateCouponUseCase({ id: 'c-1', restaurantId: 'r-1', maxUses: 0 })

    expect(result).toEqual({
      success: false,
      reason: 'invalid',
      message: 'Max uses must be at least 1.',
    })
    expect(updateCouponForRestaurant).not.toHaveBeenCalled()
  })

  it('updates coupon and returns success on happy path', async () => {
    const existing = buildCoupon()
    const updated = buildCoupon({ description: 'Updated' })
    vi.mocked(findCouponByIdForRestaurant).mockResolvedValue(existing)
    vi.mocked(updateCouponForRestaurant).mockResolvedValue(updated)

    const result = await updateCouponUseCase({
      id: 'c-1',
      restaurantId: 'r-1',
      description: 'Updated',
    })

    expect(result).toEqual({ success: true, coupon: updated })
    expect(updateCouponForRestaurant).toHaveBeenCalledWith('c-1', 'r-1', {
      description: 'Updated',
    })
  })
})
