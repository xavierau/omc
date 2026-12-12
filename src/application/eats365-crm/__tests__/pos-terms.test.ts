// EATS-001 r10 (owner 1a), threat R5 R8: stored POS offer / condition lists are
// validated against the YAML coupon_list item schema on read; an invalid value is
// dropped for that coupon and logged by coupon id only.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { CouponPosTermsWrite, PosOfferList, PosConditionList, parseStoredPosTerms } from '../pos-terms'

// The nine Eats365 test-center coupons (main's read of its page script, 2026-12-04). IX has none.
const TEST_CENTER = {
  I: { offers: [{ offer_type: 1, discount_percentage: 10 }] },
  II: { offers: [{ offer_type: 1, discount_percentage: 15 }], conditions: [{ condition_type: 1, quantity: 2, product_code_list: ['000001'] }] },
  III: { offers: [{ offer_type: 2, discount_amount: 20 }] },
  IV: { offers: [{ offer_type: 2, discount_amount: 25 }], conditions: [{ condition_type: 2, total_price: 100 }] },
  V: { offers: [{ offer_type: 3, discount_percentage: 20, product_code_list: ['000001'] }] },
  VI: { offers: [{ offer_type: 3, discount_percentage: 25, product_code_list: ['000001'] }], conditions: [{ condition_type: 3, quantity: 5 }] },
  VII: { offers: [{ offer_type: 4, discount_amount: 10, product_code_list: ['000001', '000002'] }] },
  VIII: { offers: [{ offer_type: 5, product_code_list: ['000001'] }] },
}

afterEach(() => vi.restoreAllMocks())

describe('the test center definitions are valid and parse to themselves', () => {
  it.each(Object.entries(TEST_CENTER))('%s', (_label, terms) => {
    const conditions = 'conditions' in terms ? terms.conditions : null
    expect(parseStoredPosTerms('c-1', { offers: terms.offers, conditions })).toEqual({ offers: terms.offers, conditions })
  })

  it('party size condition (type 4) with an optional maximum', () => {
    const c = [{ condition_type: 4, min_party_size: 2, has_max_party_size: true, max_party_size: 6 }]
    expect(PosConditionList.parse(c)).toEqual(c)
  })
})

describe('invalid stored values are dropped (null), logged by coupon id, never thrown', () => {
  it.each([
    ['not an array', { offer_type: 1, discount_percentage: 10 }],
    ['empty list', []],
    ['unknown offer_type', [{ offer_type: 7, discount_percentage: 10 }]],
    ['percentage as a string', [{ offer_type: 1, discount_percentage: '10' }]],
    ['percentage over 100', [{ offer_type: 1, discount_percentage: 150 }]],
    ['item offer without products', [{ offer_type: 3, discount_percentage: 20 }]],
    ['free item with an empty product list', [{ offer_type: 5, product_code_list: [] }]],
    ['product code not a string', [{ offer_type: 5, product_code_list: [1] }]],
    ['an extra key (R5 allow-list)', [{ offer_type: 2, discount_amount: 20, member_phone: '+85200000000' }]],
  ])('offers: %s', (_n, offers) => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {})
    expect(PosOfferList.safeParse(offers).success).toBe(false)
    expect(parseStoredPosTerms('c-bad', { offers, conditions: null })).toEqual({ offers: null, conditions: null })
    expect(log).toHaveBeenCalledTimes(1)
    const line = String(log.mock.calls[0][0])
    expect(line).toContain('coupon=c-bad')
    expect(line).toContain('pos_offer_list')
    expect(line).not.toContain('+852')
  })

  it.each([
    ['not an array', 'x'],
    ['unknown condition_type', [{ condition_type: 9, quantity: 1 }]],
    ['quantity not an integer', [{ condition_type: 3, quantity: 1.5 }]],
    ['item condition without products', [{ condition_type: 1, quantity: 2 }]],
    ['an extra key', [{ condition_type: 2, total_price: 100, note: 'x' }]],
  ])('conditions: %s', (_n, conditions) => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {})
    const offers = TEST_CENTER.I.offers
    expect(parseStoredPosTerms('c-bad', { offers, conditions })).toEqual({ offers, conditions: null })
    expect(String(log.mock.calls[0][0])).toContain('pos_condition_list')
  })

  it('nothing stored -> nulls, no log', () => {
    const log = vi.spyOn(console, 'info').mockImplementation(() => {})
    expect(parseStoredPosTerms('c-1', { offers: null, conditions: undefined })).toEqual({ offers: null, conditions: null })
    expect(log).not.toHaveBeenCalled()
  })
})

describe('review N2 (r11): a coupon is written with a stored offer list or a POS discount code, never both', () => {
  const offers = TEST_CENTER.I.offers

  it('both -> refused, so the till is never handed two discounts', () => {
    const out = CouponPosTermsWrite.safeParse({ posDiscountCode: 'ref_id', offers, conditions: null })
    expect(out.success).toBe(false)
  })

  it('either one alone, or neither -> accepted as given', () => {
    expect(CouponPosTermsWrite.parse({ posDiscountCode: null, offers, conditions: null })).toEqual({ posDiscountCode: null, offers, conditions: null })
    expect(CouponPosTermsWrite.parse({ posDiscountCode: 'ref_id', offers: null, conditions: null }).posDiscountCode).toBe('ref_id')
    expect(CouponPosTermsWrite.parse({ posDiscountCode: null, offers: null, conditions: null }).offers).toBeNull()
  })

  it('EATS-003 r2 (review S2): a blank code is refused, not read as none; send null for no code', () => {
    expect(CouponPosTermsWrite.safeParse({ posDiscountCode: '  ', offers, conditions: null }).success).toBe(false)
  })

  it('the lists are still checked against the YAML schema on write', () => {
    expect(CouponPosTermsWrite.safeParse({ posDiscountCode: null, offers: [], conditions: null }).success).toBe(false)
  })
})
