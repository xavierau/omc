// EATS-005 r2 (review I1): reads and the one write behind adoptLegacyStampRewardCoupon. Remove with
// it one release after migration 108 ships.
import { createServerSupabaseClient } from '../client'

export interface LegacyStampRewardCouponQuery {
  restaurantId: string
  memberId: string
  /** The reward's name: the old code wrote it as the coupon's description. */
  description: string
  createdFrom: string
  createdBefore: string
}

/** The oldest unlinked reward coupon of this member and reward created in [from, before), or null. */
export async function findLegacyStampRewardCoupon(query: LegacyStampRewardCouponQuery): Promise<string | null> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('coupons')
    .select('id')
    .eq('restaurant_id', query.restaurantId)
    .eq('member_id', query.memberId)
    .eq('type', 'reward')
    .is('stamp_card_id', null)
    .eq('description', query.description)
    .gte('created_at', query.createdFrom)
    .lt('created_at', query.createdBefore)
    .order('created_at', { ascending: true })
    .limit(1)
  if (error) throw new Error(`findLegacyStampRewardCoupon: ${error.message}`)
  return (data?.[0]?.id as string | undefined) ?? null
}

/** Marks the card issued with that coupon, unless something marked it (issued or failed) first. */
export async function adoptStampCardRewardCoupon(cardId: string, couponId: string): Promise<void> {
  const supabase = createServerSupabaseClient()
  const now = new Date().toISOString()
  const { error } = await supabase
    .from('member_stamp_cards')
    .update({ reward_issued_at: now, reward_coupon_id: couponId, updated_at: now })
    .eq('id', cardId)
    .is('reward_issued_at', null)
    .is('reward_failed_at', null)
  if (error) throw new Error(`adoptStampCardRewardCoupon: ${error.message}`)
}
