// EATS-003 AC-4 / threat R2: till terms from the dashboard reward and coupon forms are
// validated with CouponPosTermsWrite; anything it refuses is refused before a write.
import { describe, it, expect } from 'vitest'
import { parsePosTermsInput } from '../pos-terms'
import { NO_POS_TERMS } from '@/domain/eats365/pos-terms'

const freeItem = { offer_type: 5, product_code_list: ['ICE01'] }
const terms = (over: Record<string, unknown> = {}) => ({ posDiscountCode: null, offers: null, conditions: null, ...over })

describe('parsePosTermsInput: accepted', () => {
  it('null clears every term', () => {
    expect(parsePosTermsInput(null)).toEqual({ ok: true, terms: NO_POS_TERMS })
  })

  it('a free item with a minimum spend and a buy-N condition', () => {
    const conditions = [{ condition_type: 2, total_price: 80 }, { condition_type: 1, quantity: 2, product_code_list: ['BUN1'] }]
    expect(parsePosTermsInput(terms({ offers: [freeItem], conditions }))).toEqual({
      ok: true, terms: { posDiscountCode: null, offers: [freeItem], conditions },
    })
  })

  it('a discount code is trimmed; 64 printable characters is the most (r2, review S2)', () => {
    expect(parsePosTermsInput(terms({ posDiscountCode: '  VIP10 ' }))).toEqual({ ok: true, terms: { ...NO_POS_TERMS, posDiscountCode: 'VIP10' } })
    expect(parsePosTermsInput(terms({ posDiscountCode: ` ${'C'.repeat(64)} ` }))).toEqual({ ok: true, terms: { ...NO_POS_TERMS, posDiscountCode: 'C'.repeat(64) } })
    expect(parsePosTermsInput(terms({ posDiscountCode: '會員 VIP-10%' }))).toEqual({ ok: true, terms: { ...NO_POS_TERMS, posDiscountCode: '會員 VIP-10%' } })
  })

  it('an empty condition list is stored as none', () => {
    expect(parsePosTermsInput(terms({ offers: [freeItem], conditions: [] }))).toEqual({
      ok: true, terms: { posDiscountCode: null, offers: [freeItem], conditions: null },
    })
  })
})

describe('parsePosTermsInput: refused (AC-4)', () => {
  it.each([
    ['a discount code and an item offer together', terms({ posDiscountCode: 'VIP10', offers: [freeItem] })],
    ['an item offer with no product code', terms({ offers: [{ offer_type: 5, product_code_list: [] }] })],
    ['% off items of 0', terms({ offers: [{ offer_type: 3, discount_percentage: 0, product_code_list: ['A'] }] })],
    ['% off items over 100', terms({ offers: [{ offer_type: 3, discount_percentage: 101, product_code_list: ['A'] }] })],
    ['$ off items of 0', terms({ offers: [{ offer_type: 4, discount_amount: 0, product_code_list: ['A'] }] })],
    ['$ off items below 0', terms({ offers: [{ offer_type: 4, discount_amount: -5, product_code_list: ['A'] }] })],
    ['a minimum spend of 0', terms({ offers: [freeItem], conditions: [{ condition_type: 2, total_price: 0 }] })],
    ['a buy-N condition with quantity 0', terms({ offers: [freeItem], conditions: [{ condition_type: 1, quantity: 0, product_code_list: ['A'] }] })],
    ['an unknown field on an offer', terms({ offers: [{ ...freeItem, discount_amount: 5 }] })],
    ['an unknown field on the terms', { ...terms(), extra: true }],
    ['missing fields', { offers: [freeItem] }],
    ['not an object', 'free'],
    ['a discount code blank after trim (r2, review S2)', terms({ posDiscountCode: '   ' })],
    ['a discount code of 65 characters (r2, review S2)', terms({ posDiscountCode: 'A'.repeat(65) })],
    ['a discount code of 1 MB (r2, review S2)', terms({ posDiscountCode: 'A'.repeat(1_000_000) })],
    ['a discount code with a control character (r2, review S2)', terms({ posDiscountCode: 'VIP\u000710' })],
    ['a discount code with a line break inside (r2, review S2)', terms({ posDiscountCode: 'VIP\n10' })],
    ['a discount code with DEL (r2, review S2)', terms({ posDiscountCode: 'VIP\u007f' })],
  ])('%s', (_label, raw) => {
    const out = parsePosTermsInput(raw)
    expect(out.ok).toBe(false)
    if (!out.ok) expect(out.message).toMatch(/\S/)
  })
})
