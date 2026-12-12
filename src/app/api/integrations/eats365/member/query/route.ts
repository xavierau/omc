import { eats365Route } from '../../handler'
import { MemberQueryRequest } from '@/application/eats365-crm/contract'
import { queryEats365Member } from '@/application/eats365-crm/query-member'
import { maskPhone } from '@/application/eats365-crm/log'

// EATS-001: POST /member/query (Eats365 Third-Party CRM, tag third-party-crm-member).
export const POST = eats365Route({
  name: 'member/query',
  schema: MemberQueryRequest,
  invalidAs: 'http_400',
  run: queryEats365Member,
  describe: (req) => ({
    by: req.identifier_type,
    ...(req.identifier_type === 'phone_number' ? { phone: maskPhone(req.identifier) } : {}),
  }),
})
