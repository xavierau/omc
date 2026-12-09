import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/infrastructure/supabase/repositories/stamp-card-repository', () => ({
  openNextStampCard: vi.fn(),
}))

vi.mock('@/application/issue-stamp-card-reward', () => ({
  issueStampCardReward: vi.fn(),
}))

vi.mock('@/application/mint-and-deliver-reward', () => ({
  deliverReward: vi.fn(),
}))

vi.mock('@/infrastructure/supabase/repositories/member-repository', () => ({
  adjustMemberPoints: vi.fn(),
}))

import { completeStampCardUseCase, completePosStampCard } from '@/application/complete-stamp-card'
import { openNextStampCard } from '@/infrastructure/supabase/repositories/stamp-card-repository'
import { issueStampCardReward } from '@/application/issue-stamp-card-reward'
import { deliverReward } from '@/application/mint-and-deliver-reward'
import { adjustMemberPoints } from '@/infrastructure/supabase/repositories/member-repository'

const params = {
  restaurantId: 'r-1',
  memberId: 'm-1',
  campaignId: 'c-1',
  cardId: 'card-1',
  phone: '85291234567',
  phoneNumberId: 'phone-id-1',
  language: 'en' as const,
}

const reward = {
  id: 'rw-1',
  name: 'Free Coffee',
  pointsCost: 50,
  discountType: 'percentage' as const,
  discountValue: 100,
  couponExpiryDays: 30,
}

describe('completeStampCardUseCase', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(issueStampCardReward).mockResolvedValue({ status: 'issued', code: 'STAMP-RWD1', reward, card: {} as never })
  })

  it('issues the card\'s reward (not a retry) and does NOT touch points', async () => {
    await completeStampCardUseCase(params)

    expect(issueStampCardReward).toHaveBeenCalledWith('card-1', { retry: false })
    expect(adjustMemberPoints).not.toHaveBeenCalled()
  })

  it('delivers the stamp-variant WhatsApp for the coupon it issued', async () => {
    await completeStampCardUseCase(params)

    expect(deliverReward).toHaveBeenCalledTimes(1)
    expect(deliverReward).toHaveBeenCalledWith(
      expect.objectContaining({
        reward,
        restaurantId: 'r-1',
        memberId: 'm-1',
        phone: '85291234567',
        phoneNumberId: 'phone-id-1',
        source: 'stamp_campaign',
      }),
      'STAMP-RWD1'
    )
  })

  it('EATS-005 AC-4: sends nothing when the coupon was already issued by another call', async () => {
    vi.mocked(issueStampCardReward).mockResolvedValue({ status: 'already_issued' })

    await completeStampCardUseCase(params)

    expect(deliverReward).not.toHaveBeenCalled()
    expect(openNextStampCard).toHaveBeenCalled()
  })

  it('opens a fresh in_progress card after issuing', async () => {
    await completeStampCardUseCase(params)

    expect(openNextStampCard).toHaveBeenCalledWith({
      restaurantId: 'r-1',
      memberId: 'm-1',
      campaignId: 'c-1',
    })
  })

  it('throws when the snapshotted reward no longer exists', async () => {
    vi.mocked(issueStampCardReward).mockResolvedValue({ status: 'reward_missing', rewardId: 'rw-1' })

    await expect(completeStampCardUseCase(params)).rejects.toThrow('reward not found rw-1')
    expect(deliverReward).not.toHaveBeenCalled()
  })

  it('a failed issue propagates (the caller logs it; the reconcile issues it later)', async () => {
    vi.mocked(issueStampCardReward).mockRejectedValue(new Error('createCoupon: timeout'))

    await expect(completeStampCardUseCase(params)).rejects.toThrow('createCoupon: timeout')
    expect(openNextStampCard).not.toHaveBeenCalled()
  })
})

describe('completePosStampCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(issueStampCardReward).mockResolvedValue({ status: 'issued', code: 'STAMP-RWD1', reward, card: {} as never })
  })

  it('EATS-004 R7 / EATS-005 AC-4: issues the coupon and sends nothing', async () => {
    await completePosStampCard({ restaurantId: 'r-1', memberId: 'm-1', campaignId: 'c-1', cardId: 'card-1' })

    expect(issueStampCardReward).toHaveBeenCalledWith('card-1', { retry: false })
    expect(deliverReward).not.toHaveBeenCalled()
    expect(openNextStampCard).toHaveBeenCalled()
  })
})
