import {
  stampPosSale,
  unstampPosSale,
  type PosStampOutcome,
} from '@/infrastructure/supabase/repositories/eats365-pos-stamp-repository'
import { findStampableCampaignForMemberOrThrow } from '@/infrastructure/supabase/repositories/stamp-campaign-repository'
import { completePosStampCard } from '@/application/complete-stamp-card'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import { saleKey } from '@/domain/eats365/transaction-keys'
import { runAfterResponse } from '@/lib/after-response'
import { logEats365 } from './log'
import { afterCommit } from './after-commit'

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
  // Review S2: a failed read throws (the step stays undecided for the retry); null is a real "none".
  const campaign = await findStampableCampaignForMemberOrThrow(integration.restaurantId, memberId)
  const out = await stampPosSale(scopeOf(integration), {
    memberId, saleKey: saleKey(referenceId), campaignId: campaign?.id ?? null,
  })
  // Review M5: a replay repeats an earlier decision; the log says so.
  const replay = 'replay' in out ? String(out.replay) : null
  logEats365('transaction/close', { sid: integration.id, ref: logRef(referenceId), stamp: out.outcome, replay })
  // Only the call that completed the card mints; a replay never mints twice. Review M4: the mint
  // runs after the till's answer (inline it added up to +167 ms p95 to close), best effort and logged.
  if (isFresh(out) && out.completed) {
    const card = { restaurantId: integration.restaurantId, memberId: out.member_id, campaignId: out.campaign_id, cardId: out.card_id }
    await runAfterResponse(() => afterCommit({ route: 'transaction/close', sid: integration.id }, 'stamp card reward',
      () => completePosStampCard(card)))
  }
}

/** A completed card keeps the stamp and its reward (spec AC-3); the outcome says so in the log. */
export async function unstampPosBill(integration: PosIntegration, referenceId: string): Promise<void> {
  const out = await unstampPosSale(scopeOf(integration), { saleKey: saleKey(referenceId) })
  logEats365('transaction/void', { sid: integration.id, ref: logRef(referenceId), stamp: out.outcome })
}
