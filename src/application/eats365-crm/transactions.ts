import {
  closePosTransaction,
  reversePosPoints,
  type CloseOutcome,
} from '@/infrastructure/supabase/repositories/eats365-pos-rpc-repository'
import { findActivePosMember } from '@/infrastructure/supabase/repositories/eats365-member-repository'
import { updateMemberLastVisit } from '@/infrastructure/supabase/repositories/member-repository'
import { emitEvent } from '@/application/emit-event'
import { POINTS_PER_DOLLAR } from '@/lib/constants'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import { reversalKey, saleKey } from '@/domain/eats365/transaction-keys'
import type { TransactionCloseRequest, TransactionRefundRequest, TransactionVoidRequest } from './contract'
import { isOurId } from './ids'
import { afterCommit } from './after-commit'
import { stampPosBill, unstampPosBill } from './pos-stamps'

// EATS-001 spec AC-8..AC-10, threat R4 R8 R9 R11: points from the bill. Each
// answer is message_code 0 (the contract has no other); duplicates change
// nothing. No WhatsApp or other send happens here (R4). The RPCs turn amounts
// into points with POINTS_PER_DOLLAR, so refunds can be summed per order
// (review F8) and a void/refund that came before its close applied by it (F5).
// What follows a committed RPC (events, last visit) is best effort (G4).
// Sales are keyed `sale:<ref>`, voids and refunds `void:<ref>` / `refund:<ref>`,
// and a reversal targets `sale:<target>`, so no reference can collide across
// kinds (review H2, S1; the RPCs refuse an unprefixed key or target). A refund's
// final_price may be negative: the RPC uses its absolute value (review H3).
// EATS-004: a close with a member and final_price > 0 also earns a stamp, a void takes it back;
// refunds never touch stamps (pos-stamps.ts).

export type TransactionResponse = { message_code: 0 }
const OK: TransactionResponse = { message_code: 0 }

const scopeOf = (i: PosIntegration) => ({ integrationId: i.id, restaurantId: i.restaurantId })

export async function closeEats365Transaction(
  req: TransactionCloseRequest,
  integration: PosIntegration
): Promise<TransactionResponse> {
  const member = isOurId(req.member_id)
    ? await findActivePosMember(integration.restaurantId, { by: 'id', memberId: req.member_id })
    : null
  const { reference_id, final_price } = req.order
  const out = await closePosTransaction(scopeOf(integration), {
    memberId: member?.id ?? null, referenceId: saleKey(reference_id), amount: final_price,
    pointsPerDollar: POINTS_PER_DOLLAR, payload: req,
  })
  if (!member) return OK
  const at = { route: 'transaction/close', sid: integration.id }
  if (out.outcome === 'closed') {
    await afterCommit(at, 'last visit', () => updateMemberLastVisit(member.id))
    for (const event of closeEvents(integration.restaurantId, member.id, final_price, out)) {
      await afterCommit(at, `${event.type} event`, () => emitEvent(event))
    }
  }
  // EATS-004: also on a duplicate, so a retry completes a stamp step that failed (R2, R6).
  if (final_price > 0) await afterCommit(at, 'stamp', () => stampPosBill(integration, member.id, reference_id))
  return OK
}

/** Every close with a member is a visit (review G7); the events only when the order earned points. */
function closeEvents(
  restaurantId: string, memberId: string, amount: number, out: Extract<CloseOutcome, { outcome: 'closed' }>
): Array<Parameters<typeof emitEvent>[0]> {
  if (out.points <= 0) return []
  const base = { restaurantId, memberId, source: 'eats365' }
  const events: Array<Parameters<typeof emitEvent>[0]> = [
    { ...base, type: 'pos_transaction', dataJson: { transaction_id: out.transaction_id, amount, source: 'eats365' } },
    {
      ...base, type: 'points',
      dataJson: { amount: out.points, reason: 'pos_sale', transaction_id: out.transaction_id, source: 'eats365', balance_after: out.balance },
    },
  ]
  if (out.reversed_points > 0) {
    events.push({
      ...base, type: 'pos_refund',
      dataJson: {
        transaction_id: out.transaction_id, points_deducted: out.reversed_points, reason: 'pending_reversal',
        source: 'eats365', balance_after: out.balance,
      },
    })
  }
  return events
}

export async function voidEats365Transaction(
  req: TransactionVoidRequest,
  integration: PosIntegration
): Promise<TransactionResponse> {
  const out = await reversePosPoints(scopeOf(integration), {
    type: 'void', externalId: reversalKey('void', req.reference_id), targetId: saleKey(req.reference_id),
    amount: null, pointsPerDollar: POINTS_PER_DOLLAR, payload: req,
  })
  await logReversal(integration, out, 'void')
  // EATS-004: on a duplicate too, so a retried void completes a missed unstamp (R3).
  await afterCommit({ route: 'transaction/void', sid: integration.id }, 'unstamp', () => unstampPosBill(integration, req.reference_id))
  return OK
}

export async function refundEats365Transaction(
  req: TransactionRefundRequest,
  integration: PosIntegration
): Promise<TransactionResponse> {
  const { reference_id, target_reference_id, final_price } = req.order
  const out = await reversePosPoints(scopeOf(integration), {
    type: 'refund', externalId: reversalKey('refund', reference_id), targetId: saleKey(target_reference_id),
    amount: final_price, pointsPerDollar: POINTS_PER_DOLLAR, payload: req,
  })
  await logReversal(integration, out, 'refund')
  return OK
}

async function logReversal(
  integration: PosIntegration,
  out: Awaited<ReturnType<typeof reversePosPoints>>,
  reason: 'void' | 'refund'
): Promise<void> {
  if (out.outcome !== 'reversed' || !out.member_id || out.points <= 0) return
  const memberId = out.member_id
  await afterCommit({ route: `transaction/${reason}`, sid: integration.id }, `${reason} event`, () => emitEvent({
    restaurantId: integration.restaurantId, memberId, type: 'pos_refund', source: 'eats365',
    dataJson: { transaction_id: out.transaction_id, points_deducted: out.points, reason, source: 'eats365', balance_after: out.balance },
  }))
}
