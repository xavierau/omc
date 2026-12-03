import { closePosTransaction, reversePosPoints } from '@/infrastructure/supabase/repositories/eats365-pos-rpc-repository'
import { findActivePosMember } from '@/infrastructure/supabase/repositories/eats365-member-repository'
import { updateMemberLastVisit } from '@/infrastructure/supabase/repositories/member-repository'
import { emitEvent } from '@/application/emit-event'
import { pointsForFinalPrice } from '@/domain/eats365/points'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import type { TransactionCloseRequest, TransactionRefundRequest, TransactionVoidRequest } from './contract'
import { isOurId } from './ids'

// EATS-001 spec AC-8..AC-10, threat R4 R8 R9 R11: points from the bill. Each
// answer is message_code 0 (the contract has no other); duplicates change
// nothing. No WhatsApp or other send happens here (R4).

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
    memberId: member?.id ?? null, referenceId: reference_id, amount: final_price,
    points: member ? pointsForFinalPrice(final_price) : 0, payload: req,
  })
  if (out.outcome !== 'closed' || !member || out.points <= 0) return OK
  await updateMemberLastVisit(member.id)
  const restaurantId = integration.restaurantId
  await emitEvent({
    restaurantId, memberId: member.id, type: 'pos_transaction', source: 'eats365',
    dataJson: { transaction_id: out.transaction_id, amount: final_price, source: 'eats365' },
  })
  await emitEvent({
    restaurantId, memberId: member.id, type: 'points', source: 'eats365',
    dataJson: { amount: out.points, reason: 'pos_sale', transaction_id: out.transaction_id, source: 'eats365', balance_after: out.balance },
  })
  return OK
}

export async function voidEats365Transaction(
  req: TransactionVoidRequest,
  integration: PosIntegration
): Promise<TransactionResponse> {
  const out = await reversePosPoints(scopeOf(integration), {
    type: 'void', externalId: `void:${req.reference_id}`, targetId: req.reference_id,
    requestedPoints: 0, amount: null, payload: req,
  })
  await logReversal(integration, out, 'void')
  return OK
}

export async function refundEats365Transaction(
  req: TransactionRefundRequest,
  integration: PosIntegration
): Promise<TransactionResponse> {
  const { reference_id, target_reference_id, final_price } = req.order
  const out = await reversePosPoints(scopeOf(integration), {
    type: 'refund', externalId: reference_id, targetId: target_reference_id,
    requestedPoints: pointsForFinalPrice(final_price), amount: final_price, payload: req,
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
  await emitEvent({
    restaurantId: integration.restaurantId, memberId: out.member_id, type: 'pos_refund', source: 'eats365',
    dataJson: { transaction_id: out.transaction_id, points_deducted: out.points, reason, source: 'eats365', balance_after: out.balance },
  })
}
