import { eats365Route } from '../../handler'
import { CouponRedeemRequest } from '@/application/eats365-crm/contract'
import { redeemEats365Coupon } from '@/application/eats365-crm/coupons'

// EATS-001: POST /coupon/redeem (Eats365 Third-Party CRM, tag third-party-crm-coupon).
export const POST = eats365Route({
  name: 'coupon/redeem',
  schema: CouponRedeemRequest,
  invalidAs: 'code_2005',
  run: redeemEats365Coupon,
})
