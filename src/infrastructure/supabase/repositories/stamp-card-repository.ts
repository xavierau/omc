// member_stamp_cards reads/writes for the application layer. The apply_stamp /
// reverse_stamp RPCs own the in-transaction card mutations; these helpers cover
// the application-driven card lifecycle: read the just-completed card (to mint
// off its SNAPSHOTTED reward_id) and open the fresh in_progress card after reset.
import { createServerSupabaseClient } from '../client'

export interface StampCardRecord {
  id: string
  restaurantId: string
  memberId: string
  campaignId: string
  stampsCount: number
  stampsRequired: number
  rewardId: string
  status: 'in_progress' | 'completed'
  /** EATS-005 r2: when the card completed (bounds the pre-108 coupon adoption, review I1). */
  completedAt: string | null
  /** EATS-005 (migration 108): the reward coupon was minted, or the card predates the marker. */
  rewardIssuedAt: string | null
  /** EATS-005: the reconcile found the card's reward gone; never retried. */
  rewardFailedAt: string | null
}

function mapRow(row: Record<string, unknown>): StampCardRecord {
  return {
    id: row.id as string,
    restaurantId: row.restaurant_id as string,
    memberId: row.member_id as string,
    campaignId: row.campaign_id as string,
    stampsCount: Number(row.stamps_count),
    stampsRequired: Number(row.stamps_required),
    rewardId: row.reward_id as string,
    status: row.status as StampCardRecord['status'],
    completedAt: (row.completed_at as string | null) ?? null,
    rewardIssuedAt: (row.reward_issued_at as string | null) ?? null,
    rewardFailedAt: (row.reward_failed_at as string | null) ?? null,
  }
}

export async function getStampCardById(
  cardId: string
): Promise<StampCardRecord | null> {
  const supabase = createServerSupabaseClient()
  const { data } = await supabase
    .from('member_stamp_cards')
    .select('*')
    .eq('id', cardId)
    .single()
  if (!data) return null
  return mapRow(data)
}

export interface OpenNextStampCardParams {
  restaurantId: string
  memberId: string
  campaignId: string
}

/**
 * Open a fresh in_progress card after a completion. Snapshots the CURRENT campaign
 * terms (a later edit cannot move the next card's goalposts mid-flight). Idempotent
 * against the uq_member_stamp_card_inprogress partial unique index: a concurrent
 * open is swallowed so a double-complete never errors the loop.
 */
export async function openNextStampCard(
  params: OpenNextStampCardParams
): Promise<void> {
  const supabase = createServerSupabaseClient()
  const { data: campaign } = await supabase
    .from('stamp_campaigns')
    .select('stamps_required, reward_id')
    .eq('id', params.campaignId)
    .eq('restaurant_id', params.restaurantId)
    .single()
  if (!campaign) throw new Error(`openNextStampCard: campaign not found ${params.campaignId}`)

  const { error } = await supabase.from('member_stamp_cards').insert({
    restaurant_id: params.restaurantId,
    member_id: params.memberId,
    campaign_id: params.campaignId,
    stamps_required: campaign.stamps_required,
    reward_id: campaign.reward_id,
  })
  if (error && !error.message.includes('uq_member_stamp_card_inprogress')) {
    throw new Error(`openNextStampCard: ${error.message}`)
  }
}

export interface PendingStampRewardQuery {
  completedBefore: string
  limit: number
  /** Narrows the scan to these restaurants (tests); absent = every restaurant. */
  restaurantIds?: string[]
}

/** EATS-005: completed cards with neither a reward coupon nor a failure, oldest first (R5). */
export async function listPendingStampRewardCards(query: PendingStampRewardQuery): Promise<string[]> {
  const supabase = createServerSupabaseClient()
  let select = supabase
    .from('member_stamp_cards')
    .select('id')
    .eq('status', 'completed')
    .is('reward_issued_at', null)
    .is('reward_failed_at', null)
    .lte('completed_at', query.completedBefore)
  if (query.restaurantIds) select = select.in('restaurant_id', query.restaurantIds)
  const { data, error } = await select.order('completed_at', { ascending: true }).limit(query.limit)
  if (error) throw new Error(`listPendingStampRewardCards: ${error.message}`)
  return (data ?? []).map((row) => row.id as string)
}

/** EATS-005 (R5): the card's reward no longer exists; the reconcile skips it from now on. */
export async function markStampCardRewardFailed(cardId: string): Promise<void> {
  const supabase = createServerSupabaseClient()
  const { error } = await supabase
    .from('member_stamp_cards')
    .update({ reward_failed_at: new Date().toISOString() })
    .eq('id', cardId)
    .is('reward_issued_at', null)
  if (error) throw new Error(`markStampCardRewardFailed: ${error.message}`)
}
