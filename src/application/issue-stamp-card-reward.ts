// EATS-005 (threat R1, R2, R4, R5): the one routine that mints a completed card's reward coupon,
// used by the staff-scan and POS completions and by the reconcile. The coupon carries the card id,
// and the database allows one coupon per card (migration 108), so any number of calls, in any
// order or at once, leave exactly one. Member, restaurant and reward come from the card row only.
// Only the call that minted records the reward_redeem event; it sends nothing (callers decide).
// r2: a reward read error propagates (only a missing reward marks the card failed, review C1); a
// retry first adopts a coupon the pre-108 code minted for the card (review I1); the event write is
// best effort, the coupon and the card marker are the record (review M1).
import {
  getStampCardById,
  markStampCardRewardFailed,
  type StampCardRecord,
} from '@/infrastructure/supabase/repositories/stamp-card-repository'
import { findRewardById } from '@/infrastructure/supabase/repositories/reward-repository'
import { isStampCardRewardConflict, mintRewardCoupon, type MintRewardRecord } from '@/application/mint-and-deliver-reward'
import { emitEvent } from '@/application/emit-event'
import { adoptLegacyStampRewardCoupon } from '@/application/adopt-legacy-stamp-reward-coupon'

export type IssueStampCardRewardResult =
  | { status: 'issued'; code: string; reward: MintRewardRecord; card: StampCardRecord }
  | { status: 'already_issued' }
  | { status: 'reward_missing'; rewardId: string }

export interface IssueStampCardRewardOptions {
  /** true when the reconcile issues it, recorded on the event (R4). */
  retry: boolean
}

export async function issueStampCardReward(
  cardId: string,
  options: IssueStampCardRewardOptions
): Promise<IssueStampCardRewardResult> {
  const card = await getStampCardById(cardId)
  if (!card || card.status !== 'completed') throw new Error(`issueStampCardReward: no completed card ${cardId}`)
  if (card.rewardIssuedAt || card.rewardFailedAt) return { status: 'already_issued' }

  const reward = await findRewardById(card.rewardId)
  if (!reward || reward.restaurantId !== card.restaurantId) {
    await markStampCardRewardFailed(card.id)
    return { status: 'reward_missing', rewardId: card.rewardId }
  }
  if (options.retry && await adoptLegacyStampRewardCoupon(card, reward)) return { status: 'already_issued' }

  const code = await mintOnce(card, reward)
  if (code === null) return { status: 'already_issued' }
  await logIssue(card, reward, code, options.retry)
  return { status: 'issued', code, reward, card }
}

/** The coupon code, or null when another call already minted this card's coupon. */
async function mintOnce(card: StampCardRecord, reward: MintRewardRecord): Promise<string | null> {
  try {
    return await mintRewardCoupon({ reward, restaurantId: card.restaurantId, memberId: card.memberId, stampCardId: card.id })
  } catch (err) {
    if (isStampCardRewardConflict(err)) return null
    throw err
  }
}

/** Best effort (review M1): a failed event write must not hide the issued coupon from the caller. */
async function logIssue(card: StampCardRecord, reward: MintRewardRecord, code: string, retry: boolean): Promise<void> {
  try {
    await emitReward(card, reward, code, retry)
  } catch (err) {
    console.warn(`[StampRewards] reward_redeem event not recorded card=${card.id}:`, (err as Error).name)
  }
}

async function emitReward(card: StampCardRecord, reward: MintRewardRecord, code: string, retry: boolean): Promise<void> {
  await emitEvent({
    restaurantId: card.restaurantId,
    memberId: card.memberId,
    type: 'reward_redeem',
    source: 'stamp_campaign',
    dataJson: {
      reward_id: reward.id,
      reward_name: reward.name,
      coupon_code: code,
      campaign_id: card.campaignId,
      card_id: card.id,
      source: 'stamp_campaign',
      ...(retry ? { retry: true } : {}),
    },
  })
}
