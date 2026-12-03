// EATS-001: Eats365 Third-Party CRM message codes (docs.eats365pos.net
// /translation/en.json, crm_message_code.message.*, API 20250410).
export const Eats365Code = {
  OK: 0,
  MEMBER_NOT_FOUND: 1000,
  COUPON_NOT_EXIST: 2000,
  COUPON_REDEEMED: 2001,
  COUPON_ROLLED_BACK: 2002,
  COUPON_CUSTOM_ERROR: 2005,
} as const

export type Eats365MessageCode = (typeof Eats365Code)[keyof typeof Eats365Code]
