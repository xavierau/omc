// EATS-001 r10: the setup script seeds exactly the Eats365 test center's nine coupons
// (main's read of the test-center page script, 2026-12-04), each valid against the YAML schema.
import { describe, it, expect } from 'vitest'
import { TEST_COUPONS, SCRIPT_TITLES } from './eats365-crm-setup-coupons'
import { PosConditionList, PosOfferList } from '@/application/eats365-crm/pos-terms'

const EXPECTED = {
  I: { offers: [{ offer_type: 1, discount_percentage: 10 }], conditions: null },
  II: { offers: [{ offer_type: 1, discount_percentage: 15 }], conditions: [{ condition_type: 1, quantity: 2, product_code_list: ['000001'] }] },
  III: { offers: [{ offer_type: 2, discount_amount: 20 }], conditions: null },
  IV: { offers: [{ offer_type: 2, discount_amount: 25 }], conditions: [{ condition_type: 2, total_price: 100 }] },
  V: { offers: [{ offer_type: 3, discount_percentage: 20, product_code_list: ['000001'] }], conditions: null },
  VI: { offers: [{ offer_type: 3, discount_percentage: 25, product_code_list: ['000001'] }], conditions: [{ condition_type: 3, quantity: 5 }] },
  VII: { offers: [{ offer_type: 4, discount_amount: 10, product_code_list: ['000001', '000002'] }], conditions: null },
  VIII: { offers: [{ offer_type: 5, product_code_list: ['000001'] }], conditions: null },
  IX: { offers: null, conditions: null },
}

describe('the nine test-center coupons', () => {
  it('labels I-IX, distinct titles', () => {
    expect(TEST_COUPONS.map((c) => c.label)).toEqual(Object.keys(EXPECTED))
    expect(new Set(SCRIPT_TITLES).size).toBe(9)
  })

  it.each(TEST_COUPONS.map((c) => [c.label, c] as const))('%s stores exactly the test center definition', (label, c) => {
    expect({ offers: c.offers, conditions: c.conditions }).toEqual(EXPECTED[label as keyof typeof EXPECTED])
    if (c.offers) expect(PosOfferList.parse(c.offers)).toEqual(c.offers)
    if (c.conditions) expect(PosConditionList.parse(c.conditions)).toEqual(c.conditions)
  })

  it('IX is the POS discount code ref_id; I-VIII have none', () => {
    expect(TEST_COUPONS.filter((c) => c.posDiscountCode !== null).map((c) => [c.label, c.posDiscountCode])).toEqual([['IX', 'ref_id']])
  })
})
