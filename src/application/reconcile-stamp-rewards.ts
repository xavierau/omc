// EATS-005 (spec AC-1, AC-3, AC-4; threat R3, R5): issues the reward coupon of every completed
// stamp card whose immediate issue failed or never ran (a failed mint, a restart after the till's
// answer). Run by GET /api/cron/stamp-rewards. Bounded: a card is picked up only after a grace
// period (the immediate path gets there first), at most `limit` cards per run, and a card whose
// reward is gone is marked failed once and skipped after that. Sends nothing; logs counts and
// card ids only.
import { listPendingStampRewardCards, type PendingStampRewardQuery } from '@/infrastructure/supabase/repositories/stamp-card-repository'
import { issueStampCardReward, type IssueStampCardRewardResult } from '@/application/issue-stamp-card-reward'

export const STAMP_REWARD_GRACE_MS = 10 * 60_000
export const STAMP_REWARD_BATCH = 50

export interface ReconcileStampRewardsDeps {
  listPending: (query: Omit<PendingStampRewardQuery, 'restaurantIds'>) => Promise<string[]>
  issue: (cardId: string) => Promise<IssueStampCardRewardResult>
}

export interface ReconcileStampRewardsOptions {
  graceMs?: number
  limit?: number
  now?: Date
}

export interface ReconcileStampRewardsResult {
  stampRewardsIssued: number
  stampRewardsAlreadyIssued: number
  stampRewardsFailed: number
  stampRewardsErrored: number
}

export function stampRewardDeps(): ReconcileStampRewardsDeps {
  return {
    listPending: (query) => listPendingStampRewardCards(query),
    issue: (cardId) => issueStampCardReward(cardId, { retry: true }),
  }
}

type Outcome = IssueStampCardRewardResult['status'] | 'error'

export async function reconcileStampRewards(
  deps: ReconcileStampRewardsDeps,
  options: ReconcileStampRewardsOptions = {}
): Promise<ReconcileStampRewardsResult> {
  const now = options.now ?? new Date()
  const completedBefore = new Date(now.getTime() - (options.graceMs ?? STAMP_REWARD_GRACE_MS)).toISOString()
  const cardIds = await deps.listPending({ completedBefore, limit: options.limit ?? STAMP_REWARD_BATCH })
  const outcomes: Outcome[] = []
  for (const cardId of cardIds) outcomes.push(await issueOne(deps, cardId))
  const result = tally(outcomes)
  console.info('[StampRewards] reconcile', JSON.stringify({ scanned: cardIds.length, ...result }))
  return result
}

/** One card's outcome; an error is logged with the card id and does not stop the run. */
async function issueOne(deps: ReconcileStampRewardsDeps, cardId: string): Promise<Outcome> {
  try {
    const out = await deps.issue(cardId)
    if (out.status === 'issued') console.info(`[StampRewards] issued card=${cardId}`)
    if (out.status === 'reward_missing') console.warn(`[StampRewards] reward missing, card marked failed card=${cardId}`)
    return out.status
  } catch (err) {
    console.error(`[StampRewards] issue failed card=${cardId}:`, (err as Error).name)
    return 'error'
  }
}

function tally(outcomes: Outcome[]): ReconcileStampRewardsResult {
  const count = (status: Outcome) => outcomes.filter((o) => o === status).length
  return {
    stampRewardsIssued: count('issued'),
    stampRewardsAlreadyIssued: count('already_issued'),
    stampRewardsFailed: count('reward_missing'),
    stampRewardsErrored: count('error'),
  }
}
