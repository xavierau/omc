// EATS-001 r10 (owner 1a): the offers and conditions of one entry of the Eats365
// /member/query `coupon_list` (API 20250410, docs.eats365pos.net/yaml/api.yaml).
// A coupon may store them as given; the POS applies the offer and checks the
// conditions at the till, OhMyClient only passes them through.

/** offer_type: 1 % whole bill · 2 $ whole bill · 3 % on item · 4 $ on item · 5 free items · 6 $ on one item. */
export type Eats365Offer =
  | { offer_type: 1; discount_percentage: number }
  | { offer_type: 2; discount_amount: number }
  | { offer_type: 3; discount_percentage: number; product_code_list: string[] }
  | { offer_type: 4; discount_amount: number; product_code_list: string[] }
  | { offer_type: 5; product_code_list: string[] }
  | { offer_type: 6; discount_amount: number; product_code_list?: string[] }

/** condition_type: 1 item with quantity · 2 order total · 3 order SKU quantity · 4 party size. All must hold (AND). */
export type Eats365Condition =
  | { condition_type: 1; quantity: number; product_code_list: string[] }
  | { condition_type: 2; total_price: number }
  | { condition_type: 3; quantity: number }
  | { condition_type: 4; min_party_size: number; has_max_party_size?: boolean; max_party_size?: number }

/** A coupon's stored lists after validation; null = none stored, or the stored value was invalid. */
export interface StoredPosTerms {
  offers: Eats365Offer[] | null
  conditions: Eats365Condition[] | null
}

export const NO_STORED_POS_TERMS: StoredPosTerms = { offers: null, conditions: null }

/**
 * EATS-003: the till terms a reward or coupon is written with. A POS discount code or an
 * offer list, not both; null = none (the reward's or coupon's own discount applies).
 */
export interface PosTerms {
  posDiscountCode: string | null
  offers: Eats365Offer[] | null
  conditions: Eats365Condition[] | null
}

export const NO_POS_TERMS: PosTerms = { posDiscountCode: null, offers: null, conditions: null }
