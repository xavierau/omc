import { eats365Route } from '../../handler'
import { TransactionCloseRequest } from '@/application/eats365-crm/contract'
import { closeEats365Transaction } from '@/application/eats365-crm/transactions'

// EATS-001: POST /transaction/close (Eats365 Third-Party CRM, tag third-party-crm-transaction).
export const POST = eats365Route({
  name: 'transaction/close',
  schema: TransactionCloseRequest,
  invalidAs: 'http_400',
  run: closeEats365Transaction,
})
