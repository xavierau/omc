// EATS-005 (threat R1, R2, R4, R5): the issue routine reads member, restaurant and reward from the
// card only, treats the one-coupon-per-card conflict as "already issued", and records the event
// only for the call that minted, marked as a retry when the reconcile issued it.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/infrastructure/supabase/repositories/stamp-card-repository', () => ({
  getStampCardById: vi.fn(),
  markStampCardRewardFailed: vi.fn(),
}))
vi.mock('@/infrastructure/supabase/repositories/reward-repository', () => ({ findRewardById: vi.fn() }))
vi.mock('@/application/mint-and-deliver-reward', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/application/mint-and-deliver-reward')>()
  return { isStampCardRewardConflict: real.isStampCardRewardConflict, mintRewardCoupon: vi.fn() }
})
vi.mock('@/application/emit-event', () => ({ emitEvent: vi.fn() }))
vi.mock('@/application/adopt-legacy-stamp-reward-coupon', () => ({ adoptLegacyStampRewardCoupon: vi.fn() }))

import { issueStampCardReward } from '@/application/issue-stamp-card-reward'
import { getStampCardById, markStampCardRewardFailed } from '@/infrastructure/supabase/repositories/stamp-card-repository'
import { findRewardById } from '@/infrastructure/supabase/repositories/reward-repository'
import { mintRewardCoupon } from '@/application/mint-and-deliver-reward'
import { emitEvent } from '@/application/emit-event'
import { adoptLegacyStampRewardCoupon } from '@/application/adopt-legacy-stamp-reward-coupon'

const card = {
  id: 'card-1', restaurantId: 'r-1', memberId: 'm-1', campaignId: 'c-1', stampsCount: 5, stampsRequired: 5,
  rewardId: 'rw-1', status: 'completed' as const, completedAt: '2026-12-07T10:00:00+00:00', rewardIssuedAt: null, rewardFailedAt: null,
}
const reward = {
  id: 'rw-1', restaurantId: 'r-1', name: 'Free Coffee', pointsCost: 0, discountType: 'fixed_amount' as const,
  discountValue: 30, couponExpiryDays: 14, isActive: true, sortOrder: 0,
  posTerms: { posDiscountCode: 'COF30', offers: null, conditions: null },
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getStampCardById).mockResolvedValue(card)
  vi.mocked(findRewardById).mockResolvedValue(reward)
  vi.mocked(mintRewardCoupon).mockResolvedValue('STAMP-1')
  vi.mocked(adoptLegacyStampRewardCoupon).mockResolvedValue(false)
})

describe('issueStampCardReward', () => {
  it('R2: mints onto the card\'s member and restaurant with the card\'s reward and its till terms, linked to the card', async () => {
    const out = await issueStampCardReward('card-1', { retry: false })
    expect(out.status).toBe('issued')
    expect(findRewardById).toHaveBeenCalledWith('rw-1')
    expect(mintRewardCoupon).toHaveBeenCalledWith({ reward, restaurantId: 'r-1', memberId: 'm-1', stampCardId: 'card-1' })
  })

  it('R4: one reward_redeem event; a reconcile issue is marked retry, an immediate one is not', async () => {
    await issueStampCardReward('card-1', { retry: true })
    await issueStampCardReward('card-1', { retry: false })
    const data = vi.mocked(emitEvent).mock.calls.map(([e]) => e.dataJson)
    expect(data[0]).toMatchObject({ card_id: 'card-1', coupon_code: 'STAMP-1', retry: true, source: 'stamp_campaign' })
    expect(data[1]).not.toHaveProperty('retry')
  })

  it.each([
    ['the unique index', 'createCoupon: duplicate key value violates unique constraint "uq_coupons_stamp_card"'],
    ['the 108 trigger', 'createCoupon: stamp_card_reward: card card-1 already issued'],
  ])('R1: a conflict from %s -> already_issued, no event', async (_from, message) => {
    vi.mocked(mintRewardCoupon).mockRejectedValue(new Error(message))
    expect(await issueStampCardReward('card-1', { retry: true })).toEqual({ status: 'already_issued' })
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('any other mint error propagates', async () => {
    vi.mocked(mintRewardCoupon).mockRejectedValue(new Error('createCoupon: timeout'))
    await expect(issueStampCardReward('card-1', { retry: true })).rejects.toThrow('timeout')
  })

  it('a card already issued or failed -> already_issued without minting', async () => {
    vi.mocked(getStampCardById).mockResolvedValue({ ...card, rewardIssuedAt: '2026-12-01T00:00:00Z' })
    expect(await issueStampCardReward('card-1', { retry: true })).toEqual({ status: 'already_issued' })
    vi.mocked(getStampCardById).mockResolvedValue({ ...card, rewardFailedAt: '2026-12-01T00:00:00Z' })
    expect(await issueStampCardReward('card-1', { retry: true })).toEqual({ status: 'already_issued' })
    expect(mintRewardCoupon).not.toHaveBeenCalled()
  })

  it.each([['gone', null], ['of another restaurant', { ...reward, restaurantId: 'r-2' }]])(
    'R5: the reward is %s -> card marked failed, nothing minted', async (_why, found) => {
      vi.mocked(findRewardById).mockResolvedValue(found)
      expect(await issueStampCardReward('card-1', { retry: true })).toEqual({ status: 'reward_missing', rewardId: 'rw-1' })
      expect(markStampCardRewardFailed).toHaveBeenCalledWith('card-1')
      expect(mintRewardCoupon).not.toHaveBeenCalled()
    })

  it('r2 C1: a reward read error propagates; the card is not marked failed', async () => {
    vi.mocked(findRewardById).mockRejectedValue(new Error('findRewardById: canceling statement due to statement timeout'))
    await expect(issueStampCardReward('card-1', { retry: true })).rejects.toThrow('statement timeout')
    expect(markStampCardRewardFailed).not.toHaveBeenCalled()
    expect(mintRewardCoupon).not.toHaveBeenCalled()
  })

  it('r2 I1: a retry that adopts a pre-108 coupon -> already_issued, nothing minted, no event', async () => {
    vi.mocked(adoptLegacyStampRewardCoupon).mockResolvedValue(true)
    expect(await issueStampCardReward('card-1', { retry: true })).toEqual({ status: 'already_issued' })
    expect(adoptLegacyStampRewardCoupon).toHaveBeenCalledWith(card, reward)
    expect(mintRewardCoupon).not.toHaveBeenCalled()
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('r2 I1: the immediate path never looks for a pre-108 coupon', async () => {
    expect((await issueStampCardReward('card-1', { retry: false })).status).toBe('issued')
    expect(adoptLegacyStampRewardCoupon).not.toHaveBeenCalled()
  })

  it('r2 M1: the event write fails -> still issued, warned with the card id', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(emitEvent).mockRejectedValueOnce(new Error('createEvent: timeout'))
    expect(await issueStampCardReward('card-1', { retry: false })).toMatchObject({ status: 'issued', code: 'STAMP-1' })
    expect(warn.mock.calls[0][0]).toContain('card=card-1')
    warn.mockRestore()
  })

  it('a card that is missing or not completed -> throws', async () => {
    vi.mocked(getStampCardById).mockResolvedValue(null)
    await expect(issueStampCardReward('card-1', { retry: true })).rejects.toThrow('no completed card')
    vi.mocked(getStampCardById).mockResolvedValue({ ...card, status: 'in_progress' })
    await expect(issueStampCardReward('card-1', { retry: true })).rejects.toThrow('no completed card')
  })
})
