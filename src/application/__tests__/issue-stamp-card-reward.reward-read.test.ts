// EATS-005 r2 (review C1): the issue routine reads the card's reward through the real reward
// repository. Only a reward that is really gone (no row, or another restaurant's) marks the card
// failed; a read error (statement timeout, PostgREST 5xx, fetch failure) propagates, so the
// reconcile counts it errored and retries the card on its next run.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { recordingSupabase } from '@/test-utils/recording-supabase'

vi.mock('@/infrastructure/supabase/client', () => ({ createServerSupabaseClient: vi.fn() }))
vi.mock('@/infrastructure/supabase/repositories/stamp-card-repository', () => ({
  getStampCardById: vi.fn(),
  markStampCardRewardFailed: vi.fn(),
}))
vi.mock('@/application/mint-and-deliver-reward', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/application/mint-and-deliver-reward')>()
  return { isStampCardRewardConflict: real.isStampCardRewardConflict, mintRewardCoupon: vi.fn() }
})
vi.mock('@/application/emit-event', () => ({ emitEvent: vi.fn() }))

import { createServerSupabaseClient } from '@/infrastructure/supabase/client'
import { getStampCardById, markStampCardRewardFailed } from '@/infrastructure/supabase/repositories/stamp-card-repository'
import { findRewardById } from '@/infrastructure/supabase/repositories/reward-repository'
import { mintRewardCoupon } from '@/application/mint-and-deliver-reward'
import { issueStampCardReward } from '@/application/issue-stamp-card-reward'

const card = {
  id: 'card-1', restaurantId: 'r-1', memberId: 'm-1', campaignId: 'c-1', stampsCount: 5, stampsRequired: 5,
  rewardId: 'rw-1', status: 'completed' as const, completedAt: '2026-12-07T10:00:00+00:00', rewardIssuedAt: null, rewardFailedAt: null,
}
const rewardRow = {
  id: 'rw-1', restaurant_id: 'r-1', name: 'Free Coffee', points_cost: 0, discount_type: 'fixed_amount', discount_value: 30,
  coupon_expiry_days: 14, is_active: true, sort_order: 0,
}
const TIMEOUT = { message: 'canceling statement due to statement timeout' }

function rewardsReturn(result: { data?: unknown; error?: { message: string } }) {
  const rec = recordingSupabase([result])
  vi.mocked(createServerSupabaseClient).mockReturnValue(rec.client as never)
  return rec
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getStampCardById).mockResolvedValue(card)
  vi.mocked(mintRewardCoupon).mockResolvedValue('STAMP-1')
})

describe('findRewardById (C1)', () => {
  it('reads one reward by id with maybeSingle', async () => {
    const rec = rewardsReturn({ data: rewardRow })
    expect(await findRewardById('rw-1')).toMatchObject({ id: 'rw-1', restaurantId: 'r-1', name: 'Free Coffee' })
    expect(rec.queries[0].table).toBe('rewards')
    expect(rec.queries[0].calls).toContainEqual(['eq', 'id', 'rw-1'])
    expect(rec.queries[0].calls).toContainEqual(['maybeSingle'])
  })

  it('no row -> null', async () => {
    rewardsReturn({ data: null })
    expect(await findRewardById('rw-1')).toBeNull()
  })

  it('a read error -> throws, never null', async () => {
    rewardsReturn({ error: TIMEOUT })
    await expect(findRewardById('rw-1')).rejects.toThrow('findRewardById: canceling statement due to statement timeout')
  })
})

describe('issueStampCardReward on a reward read (C1)', () => {
  it('a reward read error propagates; the card is not marked failed and nothing is minted', async () => {
    rewardsReturn({ error: TIMEOUT })
    await expect(issueStampCardReward('card-1', { retry: false })).rejects.toThrow('statement timeout')
    expect(markStampCardRewardFailed).not.toHaveBeenCalled()
    expect(mintRewardCoupon).not.toHaveBeenCalled()
  })

  it('a reward that is really gone still marks the card failed', async () => {
    rewardsReturn({ data: null })
    expect(await issueStampCardReward('card-1', { retry: false })).toEqual({ status: 'reward_missing', rewardId: 'rw-1' })
    expect(markStampCardRewardFailed).toHaveBeenCalledWith('card-1')
  })
})
