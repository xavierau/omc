// EATS-005 AC-3 (threat R3, R5): the reconcile is bounded (grace period, batch limit), keeps going
// past a card that throws, and logs counts and card ids only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  reconcileStampRewards,
  STAMP_REWARD_BATCH,
  STAMP_REWARD_GRACE_MS,
  type ReconcileStampRewardsDeps,
} from '@/application/reconcile-stamp-rewards'

const now = new Date('2026-12-07T10:00:00.000Z')
let deps: ReconcileStampRewardsDeps
let logs: string[]

beforeEach(() => {
  logs = []
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logs.push(args.map(String).join(' ')) })
  }
  deps = {
    listPending: vi.fn(async () => ['c-1', 'c-2', 'c-3', 'c-4']),
    issue: vi.fn(async (id: string) => {
      if (id === 'c-2') return { status: 'already_issued' as const }
      if (id === 'c-3') return { status: 'reward_missing' as const, rewardId: 'rw-gone' }
      if (id === 'c-4') throw new Error('createCoupon: duplicate key value violates "+85291234567"')
      return { status: 'issued' as const, code: 'STAMP-1', reward: {} as never, card: {} as never }
    }),
  }
})
afterEach(() => vi.restoreAllMocks())

describe('reconcileStampRewards', () => {
  it('asks for cards completed before now minus the grace period, at most one batch', async () => {
    await reconcileStampRewards(deps, { now })
    expect(deps.listPending).toHaveBeenCalledWith({
      completedBefore: new Date(now.getTime() - STAMP_REWARD_GRACE_MS).toISOString(),
      limit: STAMP_REWARD_BATCH,
    })
    expect(STAMP_REWARD_GRACE_MS).toBe(10 * 60_000)
    expect(STAMP_REWARD_BATCH).toBe(50)
  })

  it('issues each card once, continues past an error, and returns the counts', async () => {
    const out = await reconcileStampRewards(deps, { now, graceMs: 0, limit: 4 })
    expect(deps.issue).toHaveBeenCalledTimes(4)
    expect(out).toEqual({ stampRewardsIssued: 1, stampRewardsAlreadyIssued: 1, stampRewardsFailed: 1, stampRewardsErrored: 1 })
  })

  it('logs counts and card ids only: no error message, no coupon code', async () => {
    await reconcileStampRewards(deps, { now })
    const all = logs.join('\n')
    expect(all).toContain('card=c-1')
    expect(all).toContain('card=c-3')
    expect(all).toContain('card=c-4')
    expect(all).not.toContain('+852')
    expect(all).not.toContain('STAMP-1')
  })
})
