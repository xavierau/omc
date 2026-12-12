// EATS-005 r2 (review I1). Remove one release after migration 108 ships (with
// legacy-stamp-reward-coupon-repository.ts and its call in issue-stamp-card-reward.ts).
// Between migration 108 and the restart, the old code completes cards and mints their reward
// coupons without the card link, so those cards stay unmarked and the reconcile would mint a
// second coupon. Before a retry mints, it adopts such a coupon instead: same member and
// restaurant, type reward, no card link, the reward's name, created within the window after the
// card completed. Residual: a points redemption of the same reward in that window is adopted too.
import type { StampCardRecord } from '@/infrastructure/supabase/repositories/stamp-card-repository'
import type { MintRewardRecord } from '@/application/mint-and-deliver-reward'
import {
  adoptStampCardRewardCoupon,
  findLegacyStampRewardCoupon,
} from '@/infrastructure/supabase/repositories/legacy-stamp-reward-coupon-repository'

/** The old code minted right after the completion; matches the reconcile's grace period. */
export const LEGACY_COUPON_WINDOW_MS = 10 * 60_000

/** true when the card now carries an old-code coupon and must not be minted another. */
export async function adoptLegacyStampRewardCoupon(card: StampCardRecord, reward: MintRewardRecord): Promise<boolean> {
  if (!card.completedAt) return false
  const couponId = await findLegacyStampRewardCoupon({
    restaurantId: card.restaurantId,
    memberId: card.memberId,
    description: reward.name,
    createdFrom: card.completedAt,
    createdBefore: new Date(Date.parse(card.completedAt) + LEGACY_COUPON_WINDOW_MS).toISOString(),
  })
  if (!couponId) return false
  await adoptStampCardRewardCoupon(card.id, couponId)
  console.info(`[StampRewards] adopted pre-108 coupon card=${card.id} coupon=${couponId}`)
  return true
}
