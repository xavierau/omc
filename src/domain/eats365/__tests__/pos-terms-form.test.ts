// EATS-003 AC-1/AC-3/AC-4: the "At the Eats365 till" form section <-> stored till terms.
import { describe, it, expect } from 'vitest'
import { EMPTY_POS_TERMS_FORM, fromPosTermsForm, parseProductCodes, posTermsTag, toPosTermsForm, type PosTermsForm } from '../pos-terms-form'
import { NO_POS_TERMS, type PosTerms } from '../pos-terms'

const form = (over: Partial<PosTermsForm>): PosTermsForm => ({ ...EMPTY_POS_TERMS_FORM, ...over })
const item = (over: Partial<PosTermsForm> = {}) => form({ mode: 'item', offerType: '5', productCodes: 'ICE01', ...over })

describe('fromPosTermsForm', () => {
  it("'use this reward's discount' clears every term", () => {
    expect(fromPosTermsForm(EMPTY_POS_TERMS_FORM)).toEqual({ ok: true, terms: NO_POS_TERMS })
  })

  it('a discount code', () => {
    expect(fromPosTermsForm(form({ mode: 'code', code: ' VIP10 ' }))).toEqual({ ok: true, terms: { ...NO_POS_TERMS, posDiscountCode: 'VIP10' } })
  })

  it('a free item with minimum spend and buy N', () => {
    const out = fromPosTermsForm(item({ minSpendOn: true, minSpend: '80', buyOn: true, buyQuantity: '2', buyCodes: 'BUN1\nBUN2' }))
    expect(out).toEqual({
      ok: true,
      terms: {
        posDiscountCode: null,
        offers: [{ offer_type: 5, product_code_list: ['ICE01'] }],
        conditions: [{ condition_type: 2, total_price: 80 }, { condition_type: 1, quantity: 2, product_code_list: ['BUN1', 'BUN2'] }],
      },
    })
  })

  it('% off and $ off items carry their value', () => {
    expect(fromPosTermsForm(item({ offerType: '3', value: '20' }))).toMatchObject({ ok: true, terms: { offers: [{ offer_type: 3, discount_percentage: 20, product_code_list: ['ICE01'] }] } })
    expect(fromPosTermsForm(item({ offerType: '4', value: '12.5' }))).toMatchObject({ ok: true, terms: { offers: [{ offer_type: 4, discount_amount: 12.5, product_code_list: ['ICE01'] }] } })
  })

  it('terms the form cannot show are kept as stored (sent as no change)', () => {
    expect(fromPosTermsForm(form({ mode: 'kept', canKeep: true }))).toEqual({ ok: true, terms: undefined })
  })

  it.each<[string, Partial<PosTermsForm>, string]>([
    ['no discount code', { mode: 'code', code: '  ' }, 'codeRequired'],
    ['no product code', { productCodes: ' , ' }, 'productCodesRequired'],
    ['% of 0', { offerType: '3', value: '0' }, 'percentRange'],
    ['% over 100', { offerType: '3', value: '101' }, 'percentRange'],
    ['% empty', { offerType: '3', value: '' }, 'percentRange'],
    ['amount 0', { offerType: '4', value: '0' }, 'amountPositive'],
    ['minimum spend 0', { minSpendOn: true, minSpend: '0' }, 'minSpendPositive'],
    ['buy quantity 0', { buyOn: true, buyQuantity: '0', buyCodes: 'A' }, 'quantityMin'],
    ['buy quantity 1.5', { buyOn: true, buyQuantity: '1.5', buyCodes: 'A' }, 'quantityMin'],
    ['buy with no product code', { buyOn: true, buyQuantity: '2', buyCodes: '' }, 'buyCodesRequired'],
  ])('refuses %s', (_label, over, error) => {
    const base = over.mode === 'code' ? form(over) : item(over)
    expect(fromPosTermsForm(base)).toEqual({ ok: false, error })
  })
})

describe('toPosTermsForm', () => {
  it('no terms -> the reward/coupon discount', () => {
    expect(toPosTermsForm(undefined)).toEqual(EMPTY_POS_TERMS_FORM)
    expect(toPosTermsForm(NO_POS_TERMS)).toEqual(EMPTY_POS_TERMS_FORM)
  })

  it('round-trips what the form can set', () => {
    const terms: PosTerms = {
      posDiscountCode: null,
      offers: [{ offer_type: 3, discount_percentage: 25, product_code_list: ['A', 'B'] }],
      conditions: [{ condition_type: 1, quantity: 3, product_code_list: ['C'] }, { condition_type: 2, total_price: 100 }],
    }
    expect(fromPosTermsForm(toPosTermsForm(terms))).toEqual({
      ok: true, terms: { ...terms, conditions: [{ condition_type: 2, total_price: 100 }, { condition_type: 1, quantity: 3, product_code_list: ['C'] }] },
    })
    expect(toPosTermsForm({ ...NO_POS_TERMS, posDiscountCode: 'VIP' })).toMatchObject({ mode: 'code', code: 'VIP' })
  })

  it.each<[string, PosTerms]>([
    ['a whole-bill offer', { ...NO_POS_TERMS, offers: [{ offer_type: 1, discount_percentage: 10 }] }],
    ['two offers', { ...NO_POS_TERMS, offers: [{ offer_type: 5, product_code_list: ['A'] }, { offer_type: 5, product_code_list: ['B'] }] }],
    ['a party-size condition', { ...NO_POS_TERMS, offers: [{ offer_type: 5, product_code_list: ['A'] }], conditions: [{ condition_type: 4, min_party_size: 2 }] }],
    ['conditions without an offer', { ...NO_POS_TERMS, conditions: [{ condition_type: 2, total_price: 50 }] }],
  ])('%s is kept, not shown', (_label, terms) => {
    expect(toPosTermsForm(terms)).toMatchObject({ mode: 'kept', canKeep: true })
  })
})

describe('parseProductCodes', () => {
  it('splits on commas, spaces and lines, drops blanks and repeats', () => {
    expect(parseProductCodes(' A1, A2\nA3  A1,,')).toEqual(['A1', 'A2', 'A3'])
  })
})

describe('posTermsTag (list row)', () => {
  it('names the code or the offer kind; none for no terms', () => {
    expect(posTermsTag({ ...NO_POS_TERMS, posDiscountCode: 'VIP' })).toEqual({ kind: 'code', code: 'VIP' })
    expect(posTermsTag({ ...NO_POS_TERMS, offers: [{ offer_type: 5, product_code_list: ['A'] }] })).toEqual({ kind: 'offer', offerType: 5 })
    expect(posTermsTag(NO_POS_TERMS)).toBeNull()
    expect(posTermsTag(undefined)).toBeNull()
  })
})
