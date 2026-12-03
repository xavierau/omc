import { eats365Route } from '../../handler'
import { TransactionRefundRequest } from '@/application/eats365-crm/contract'
import { refundEats365Transaction } from '@/application/eats365-crm/transactions'

// EATS-001: POST /transaction/refund (Eats365 Third-Party CRM, tag third-party-crm-transaction).
export const POST = eats365Route({
  name: 'transaction/refund',
  schema: TransactionRefundRequest,
  invalidAs: 'http_400',
  run: refundEats365Transaction,
})
