import { eats365Route } from '../../handler'
import { TransactionVoidRequest } from '@/application/eats365-crm/contract'
import { voidEats365Transaction } from '@/application/eats365-crm/transactions'

// EATS-001: POST /transaction/void (Eats365 Third-Party CRM, tag third-party-crm-transaction).
export const POST = eats365Route({
  name: 'transaction/void',
  schema: TransactionVoidRequest,
  invalidAs: 'http_400',
  run: voidEats365Transaction,
})
