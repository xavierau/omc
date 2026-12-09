// EATS-001 (owner 2026-12-04): the Eats365 test center requires a member plan
// name on /member/query. OhMyClient has no tiers, so every member gets this one
// plan. discount_off stays 0 so the POS never auto-discounts a member's bill.
// Shape: docs.eats365pos.net/yaml/api.yaml, crm-integration/member/query.

export interface Eats365MemberPlan {
  name: { default: string; tc: string; sc: string; en: string }
  discount_off: number
  non_discountable_product_code_list: string[]
  code: string
}

export const STANDARD_MEMBER_PLAN: Eats365MemberPlan = {
  name: { default: 'Member', tc: '會員', sc: '会员', en: 'Member' },
  discount_off: 0,
  non_discountable_product_code_list: [],
  code: 'standard',
}
