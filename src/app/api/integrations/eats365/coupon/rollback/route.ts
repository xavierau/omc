import { eats365Route } from '../../handler'
import { CouponRollbackRequest } from '@/application/eats365-crm/contract'
import { rollbackEats365Coupon } from '@/application/eats365-crm/coupons'

// EATS-001: POST /coupon/rollback (Eats365 Third-Party CRM, tag third-party-crm-coupon).
export const POST = eats365Route({
  name: 'coupon/rollback',
  schema: CouponRollbackRequest,
  invalidAs: 'code_2005',
  run: rollbackEats365Coupon,
})
