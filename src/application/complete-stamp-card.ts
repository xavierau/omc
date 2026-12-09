// completeStampCardUseCase (§6) — fires when apply_stamp returns completed=true.
// Issues the card's reward coupon with ZERO points movement (no adjustMemberPoints),
// off the card's SNAPSHOTTED reward_id, delivers the stamp-variant celebration, and
// opens a fresh in_progress card. A failed mint/notify does NOT roll back the
// committed stamp — the caller treats this as best-effort; EATS-005: the cron
// reconcile (reconcile-stamp-rewards.ts) issues any coupon this did not.
import { openNextStampCard } from '@/infrastructure/supabase/repositories/stamp-card-repository'
import { deliverReward, type MintRewardRecord } from '@/application/mint-and-deliver-reward'
import { issueStampCardReward } from '@/application/issue-stamp-card-reward'
import { Language } from '@/domain/value-objects/language'

export interface CompleteStampCardParams {
  restaurantId: string
  memberId: string
  campaignId: string
  cardId: string
  phone: string
  phoneNumberId: string
  language: string | null
}

export async function completeStampCardUseCase(
  params: CompleteStampCardParams
): Promise<void> {
  await completeCard(params, (reward, code) => deliverReward({
    reward,
    restaurantId: params.restaurantId,
    memberId: params.memberId,
    phone: params.phone,
    phoneNumberId: params.phoneNumberId,
    language: Language.fromCodeOrDefault(params.language, Language.default()),
    source: 'stamp_campaign',
  }, code))
}

export type CompletePosStampCardParams = Pick<CompleteStampCardParams, 'restaurantId' | 'memberId' | 'campaignId' | 'cardId'>

/**
 * EATS-004 (threat R7): a card completed by an Eats365 bill. The same coupon, event and next card
 * as a staff-scan completion, but no WhatsApp: the coupon shows at the till and in the dashboard.
 */
export async function completePosStampCard(params: CompletePosStampCardParams): Promise<void> {
  await completeCard(params, null)
}

/** EATS-005 (spec AC-4): the staff path's message goes out only after this call issued the coupon. */
async function completeCard(
  params: CompletePosStampCardParams,
  deliver: ((reward: MintRewardRecord, code: string) => Promise<void>) | null
): Promise<void> {
  const issued = await issueStampCardReward(params.cardId, { retry: false })
  if (issued.status === 'reward_missing') throw new Error(`completeStampCard: reward not found ${issued.rewardId}`)
  if (issued.status === 'issued' && deliver) await deliver(issued.reward, issued.code)

  await openNextStampCard({
    restaurantId: params.restaurantId,
    memberId: params.memberId,
    campaignId: params.campaignId,
  })
}
