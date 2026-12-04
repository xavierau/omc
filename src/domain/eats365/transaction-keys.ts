// EATS-001 review H2 + S1 (r11): the keys one Eats365 order writes to
// pos_transactions.external_transaction_id. Each kind has its own prefix, so no
// POS reference_id can make a sale key equal a void or refund key: a close of
// 'refund:r-9' is 'sale:refund:r-9', never refund r-9's 'refund:r-9'. The RPCs
// refuse a key or target without its prefix (migration 104).

export type ReversalType = 'void' | 'refund'

export const saleKey = (referenceId: string): string => `sale:${referenceId}`

export const reversalKey = (type: ReversalType, referenceId: string): string => `${type}:${referenceId}`
