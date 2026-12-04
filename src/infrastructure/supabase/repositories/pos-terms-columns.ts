import type { PosTerms } from '@/domain/eats365/pos-terms'
import { readPosTerms } from '@/application/eats365-crm/pos-terms'

// EATS-003: the three till-terms columns rewards (migration 106) and coupons (104/105) share.

export function posTermsColumns(terms: PosTerms): Record<string, unknown> {
  return { pos_discount_code: terms.posDiscountCode, pos_offer_list: terms.offers, pos_condition_list: terms.conditions }
}

/** The row's terms, or undefined when none of the three columns is set. */
export function posTermsOfRow(row: Record<string, unknown>): PosTerms | undefined {
  if (row.pos_discount_code == null && row.pos_offer_list == null && row.pos_condition_list == null) return undefined
  return readPosTerms({ code: row.pos_discount_code, offers: row.pos_offer_list, conditions: row.pos_condition_list })
}
