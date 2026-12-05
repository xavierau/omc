import {
  stampPosSale,
  unstampPosSale,
  type PosStampOutcome,
} from '@/infrastructure/supabase/repositories/eats365-pos-stamp-repository'
import { findStampableCampaignForMember } from '@/infrastructure/supabase/repositories/stamp-campaign-repository'
import { completePosStampCard } from '@/application/complete-stamp-card'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import { saleKey } from '@/domain/eats365/transaction-keys'
import { logEats365 } from './log'

// EATS-004 spec AC-1..AC-5, threat R2 R3 R6 R7: the stamp a paid Eats365 bill earns and the void
// that takes it back. Both run after the points RPC has committed and are best effort for the
// answer: the caller wraps them in afterCommit, so a failure is logged and the till still gets 0;
// the close's retry (a 'duplicate') runs the stamp step again and the RPC decides once per sale.
// Logs name the integration and the order reference only: no phone, no name (R6).

const scopeOf = (i: PosIntegration) => ({ integrationId: i.id, restaurantId: i.restaurantId })
/** The POS's reference, cut to what a log line can safely carry. */
const logRef = (ref: string) => ref.replace(/[^\w:.-]/g, '?').slice(0, 64)

type FreshStamp = Extract<PosStampOutcome, { card_id: string }>
const isFresh = (out: PosStampOutcome): out is FreshStamp => 'card_id' in out

export async function stampPosBill(integration: PosIntegration, memberId: string, referenceId: string): Promise<void> {
  const campaign = await findStampableCampaignForMember(integration.restaurantId, memberId)
  const out = await stampPosSale(scopeOf(integration), {
    memberId, saleKey: saleKey(referenceId), campaignId: campaign?.id ?? null,
  })
  logEats365('transaction/close', { sid: integration.id, ref: logRef(referenceId), stamp: out.outcome })
  // Only the call that completed the card mints; a replay never mints twice.
  if (isFresh(out) && out.completed) {
    await completePosStampCard({
      restaurantId: integration.restaurantId, memberId: out.member_id, campaignId: out.campaign_id, cardId: out.card_id,
    })
  }
}

/** A completed card keeps the stamp and its reward (spec AC-3); the outcome says so in the log. */
export async function unstampPosBill(integration: PosIntegration, referenceId: string): Promise<void> {
  const out = await unstampPosSale(scopeOf(integration), { saleKey: saleKey(referenceId) })
  logEats365('transaction/void', { sid: integration.id, ref: logRef(referenceId), stamp: out.outcome })
}
