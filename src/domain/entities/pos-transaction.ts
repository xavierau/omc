/** 'void' rows come from Eats365 (migration 104 allows it); a void reverses its whole sale. */
export type PosTransactionType = 'sale' | 'refund' | 'void'

export interface PosTransaction {
  id: string
  posIntegrationId: string
  restaurantId: string
  memberId: string | null
  externalTransactionId: string
  type: PosTransactionType
  amount: number
  currency: string
  customerPhone: string | null
  pointsAwarded: number
  rawPayload: Record<string, unknown>
  processedAt: string
}
