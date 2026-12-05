import { createServerSupabaseClient } from '../client'
import type { PosScope } from './eats365-pos-rpc-repository'
import type { StampProgress } from '@/domain/eats365/stamp-progress'

// EATS-004: thin wrappers over the migration-107 RPCs (stamp on close, unstamp on void) and the
// read behind /member/query's stamp progress. The RPCs own idempotency per sale (R2), the shared
// daily cap and the tenant re-check (R1).

export type PosStampOutcome =
  | {
      outcome: 'stamped' | 'already_stamped_today'; replay: false; member_id: string; campaign_id: string
      card_id: string; stamps_count: number; stamps_required: number; completed: boolean
    }
  | { outcome: 'stamped' | 'already_stamped_today' | 'no_campaign' | 'voided' | 'reversed'; replay: boolean }
  | { outcome: 'no_sale' | 'no_member' | 'no_amount' }

export type PosUnstampOutcome = {
  outcome: 'reversed' | 'already_reversed' | 'card_completed' | 'not_stamped' | 'no_sale' | 'at_zero'
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await createServerSupabaseClient().rpc(name, args)
  if (error) throw new Error(`${name}: ${error.code ?? error.message}`)
  return data as T
}

/** campaignId null = the member has no stampable campaign (recorded, so a retry decides the same). */
export function stampPosSale(
  scope: PosScope,
  input: { memberId: string; saleKey: string; campaignId: string | null }
): Promise<PosStampOutcome> {
  return rpc('eats365_pos_stamp', {
    p_integration_id: scope.integrationId, p_restaurant_id: scope.restaurantId,
    p_member_id: input.memberId, p_sale_key: input.saleKey, p_campaign_id: input.campaignId,
  })
}

export function unstampPosSale(scope: PosScope, input: { saleKey: string }): Promise<PosUnstampOutcome> {
  return rpc('eats365_pos_unstamp', {
    p_integration_id: scope.integrationId, p_restaurant_id: scope.restaurantId, p_sale_key: input.saleKey,
  })
}

/** The member's in-progress card on the campaign, or 0 of the campaign's goal when none is open yet. */
export async function findMemberStampProgress(
  restaurantId: string,
  memberId: string,
  campaignId: string
): Promise<StampProgress | null> {
  const supabase = createServerSupabaseClient()
  const [{ data: campaign }, { data: card }] = await Promise.all([
    supabase.from('stamp_campaigns').select('name, stamps_required')
      .eq('id', campaignId).eq('restaurant_id', restaurantId).maybeSingle(),
    supabase.from('member_stamp_cards').select('stamps_count, stamps_required')
      .eq('restaurant_id', restaurantId).eq('member_id', memberId).eq('campaign_id', campaignId)
      .eq('status', 'in_progress').maybeSingle(),
  ])
  if (!campaign) return null
  return {
    campaignName: String(campaign.name),
    stampsCount: Number(card?.stamps_count ?? 0),
    stampsRequired: Number(card?.stamps_required ?? campaign.stamps_required),
  }
}
