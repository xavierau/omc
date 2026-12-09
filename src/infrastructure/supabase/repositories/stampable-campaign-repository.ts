// findStampableCampaignForMember (plan §9 honor-window grace path). The scan/stamp
// route resolves which campaign a grant lands on. Normally that is the single ACTIVE
// campaign. But when a campaign is ENDED inside its 14-day honor window, no NEW
// enrollments happen — yet a diner who ALREADY has an in-progress card must still be
// able to add their final stamp(s) and COMPLETE. So this resolver returns:
//   1. the active campaign if one is running, else
//   2. the ended-but-within-honor campaign the member has an in_progress card on.
// apply_stamp itself does not gate on campaign status, so this resolver is the only
// place the grace path must be honored.
//
// Two variants: the lenient one (staff scans, /member/query) treats a failed read as "no
// campaign", which is harmless there because nothing is stored. The OrThrow one (POS bills,
// EATS-004 review S2) throws on a failed read, because its null is recorded as the sale's final
// stamp decision and a transient error must leave the sale undecided for the till's retry.
import { createServerSupabaseClient } from '../client'
import {
  findActiveStampCampaign,
  findActiveStampCampaignOrThrow,
  type ActiveStampCampaign,
} from './stamp-campaign-repository'

export async function findStampableCampaignForMember(
  restaurantId: string,
  memberId: string
): Promise<ActiveStampCampaign | null> {
  const active = await findActiveStampCampaign(restaurantId)
  if (active) return active
  return findHonorWindowCampaign(restaurantId, memberId, false)
}

/** null only when both reads succeeded and found nothing; a failed read throws. */
export async function findStampableCampaignForMemberOrThrow(
  restaurantId: string,
  memberId: string
): Promise<ActiveStampCampaign | null> {
  const active = await findActiveStampCampaignOrThrow(restaurantId)
  if (active) return active
  return findHonorWindowCampaign(restaurantId, memberId, true)
}

async function findHonorWindowCampaign(
  restaurantId: string,
  memberId: string,
  throwOnError: boolean
): Promise<ActiveStampCampaign | null> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('member_stamp_cards')
    .select(
      'campaign_id, stamp_campaigns!inner(id, stamps_required, reward_id, ' +
        'max_stamps_per_day, status, honor_until)'
    )
    .eq('restaurant_id', restaurantId)
    .eq('member_id', memberId)
    .eq('status', 'in_progress')
    .gt('stamp_campaigns.honor_until', new Date().toISOString())
  if (error && throwOnError) throw new Error(`findHonorWindowCampaign: ${error.code ?? error.message}`)

  const rows = (data ?? []) as unknown as HonorCardRow[]
  const campaign = pickEndedHonorCampaign(rows)
  if (!campaign) return null
  return {
    id: campaign.id,
    stampsRequired: Number(campaign.stamps_required),
    rewardId: campaign.reward_id,
    maxStampsPerDay: Number(campaign.max_stamps_per_day),
  }
}

interface HonorCampaignRow {
  id: string
  stamps_required: number
  reward_id: string
  max_stamps_per_day: number
  status: string
  honor_until: string | null
}

interface HonorCardRow {
  campaign_id: string
  stamp_campaigns: HonorCampaignRow | null
}

function pickEndedHonorCampaign(
  rows: HonorCardRow[]
): HonorCampaignRow | null {
  for (const row of rows) {
    const c = row.stamp_campaigns
    if (c && c.status === 'ended') return c
  }
  return null
}
