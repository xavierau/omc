import { NO_POS_TERMS, type Eats365Condition, type Eats365Offer, type PosTerms } from './pos-terms'

// EATS-003: the "At the Eats365 till" section of the reward and coupon forms. It sets a POS
// discount code, or one item offer (3 % off items, 4 $ off items, 5 free item) with an optional
// minimum spend (condition 2) and "buy N of" (condition 1). Stored terms it cannot show (set by
// the setup script: whole-bill offers, offer 6, conditions 3/4, several offers) are kept as is.

export type PosTermsMode = 'none' | 'code' | 'item' | 'kept'
export type ItemOfferType = '3' | '4' | '5'
export type PosTermsError =
  | 'codeRequired' | 'percentRange' | 'amountPositive' | 'productCodesRequired'
  | 'minSpendPositive' | 'quantityMin' | 'buyCodesRequired'

export interface PosTermsForm {
  mode: PosTermsMode
  code: string
  offerType: ItemOfferType
  value: string
  productCodes: string
  minSpendOn: boolean
  minSpend: string
  buyOn: boolean
  buyQuantity: string
  buyCodes: string
  /** The stored terms are ones this form cannot show; 'kept' leaves them unchanged. */
  canKeep: boolean
}

export const EMPTY_POS_TERMS_FORM: PosTermsForm = {
  mode: 'none', code: '', offerType: '5', value: '', productCodes: '',
  minSpendOn: false, minSpend: '', buyOn: false, buyQuantity: '', buyCodes: '', canKeep: false,
}

/** terms undefined = send no change (mode 'kept'). */
export type PosTermsFormResult = { ok: true; terms: PosTerms | undefined } | { ok: false; error: PosTermsError }

export function parseProductCodes(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map((c) => c.trim()).filter(Boolean))]
}

export function fromPosTermsForm(form: PosTermsForm): PosTermsFormResult {
  if (form.mode === 'kept') return { ok: true, terms: undefined }
  if (form.mode === 'none') return { ok: true, terms: NO_POS_TERMS }
  if (form.mode === 'code') {
    const code = form.code.trim()
    return code ? { ok: true, terms: { ...NO_POS_TERMS, posDiscountCode: code } } : { ok: false, error: 'codeRequired' }
  }
  const offer = itemOffer(form)
  if ('error' in offer) return { ok: false, error: offer.error }
  const conditions = itemConditions(form)
  if ('error' in conditions) return { ok: false, error: conditions.error }
  return { ok: true, terms: { posDiscountCode: null, offers: [offer.value], conditions: conditions.value.length ? conditions.value : null } }
}

type Checked<T> = { value: T } | { error: PosTermsError }

function itemOffer(form: PosTermsForm): Checked<Eats365Offer> {
  const product_code_list = parseProductCodes(form.productCodes)
  const value = Number(form.value)
  if (form.offerType === '3' && !(form.value.trim() && value >= 1 && value <= 100)) return { error: 'percentRange' }
  if (form.offerType === '4' && !(value > 0)) return { error: 'amountPositive' }
  if (!product_code_list.length) return { error: 'productCodesRequired' }
  if (form.offerType === '3') return { value: { offer_type: 3, discount_percentage: value, product_code_list } }
  if (form.offerType === '4') return { value: { offer_type: 4, discount_amount: value, product_code_list } }
  return { value: { offer_type: 5, product_code_list } }
}

function itemConditions(form: PosTermsForm): Checked<Eats365Condition[]> {
  const out: Eats365Condition[] = []
  if (form.minSpendOn) {
    const total = Number(form.minSpend)
    if (!(total > 0)) return { error: 'minSpendPositive' }
    out.push({ condition_type: 2, total_price: total })
  }
  if (form.buyOn) {
    const quantity = Number(form.buyQuantity)
    if (!(Number.isInteger(quantity) && quantity >= 1)) return { error: 'quantityMin' }
    const product_code_list = parseProductCodes(form.buyCodes)
    if (!product_code_list.length) return { error: 'buyCodesRequired' }
    out.push({ condition_type: 1, quantity, product_code_list })
  }
  return { value: out }
}

export function toPosTermsForm(terms: PosTerms | undefined): PosTermsForm {
  if (!terms || isEmpty(terms)) return EMPTY_POS_TERMS_FORM
  if (terms.posDiscountCode && !terms.conditions) return { ...EMPTY_POS_TERMS_FORM, mode: 'code', code: terms.posDiscountCode }
  const offer = terms.offers?.length === 1 ? terms.offers[0] : null
  if (!offer || !isItemOffer(offer) || !conditionsFit(terms.conditions)) return { ...EMPTY_POS_TERMS_FORM, mode: 'kept', canKeep: true }
  return { ...EMPTY_POS_TERMS_FORM, mode: 'item', ...offerFields(offer), ...conditionFields(terms.conditions ?? []) }
}

function isEmpty(t: PosTerms): boolean {
  return !t.posDiscountCode && !t.offers?.length && !t.conditions?.length
}

function isItemOffer(o: Eats365Offer): o is Extract<Eats365Offer, { offer_type: 3 | 4 | 5 }> {
  return o.offer_type === 3 || o.offer_type === 4 || o.offer_type === 5
}

function conditionsFit(conditions: Eats365Condition[] | null): boolean {
  const list = conditions ?? []
  const types = list.map((c) => c.condition_type)
  return types.every((t) => t === 1 || t === 2) && new Set(types).size === types.length
}

function offerFields(o: Extract<Eats365Offer, { offer_type: 3 | 4 | 5 }>): Partial<PosTermsForm> {
  const value = o.offer_type === 3 ? String(o.discount_percentage) : o.offer_type === 4 ? String(o.discount_amount) : ''
  return { offerType: String(o.offer_type) as ItemOfferType, value, productCodes: o.product_code_list.join(', ') }
}

function conditionFields(conditions: Eats365Condition[]): Partial<PosTermsForm> {
  const out: Partial<PosTermsForm> = {}
  for (const c of conditions) {
    if (c.condition_type === 2) Object.assign(out, { minSpendOn: true, minSpend: String(c.total_price) })
    if (c.condition_type === 1) Object.assign(out, { buyOn: true, buyQuantity: String(c.quantity), buyCodes: c.product_code_list.join(', ') })
  }
  return out
}

export type PosTermsTag = { kind: 'code'; code: string } | { kind: 'offer'; offerType: Eats365Offer['offer_type'] }

/** The small list-row tag: the discount code, or the first offer's kind. */
export function posTermsTag(terms: PosTerms | undefined): PosTermsTag | null {
  if (terms?.posDiscountCode) return { kind: 'code', code: terms.posDiscountCode }
  const offer = terms?.offers?.[0]
  return offer ? { kind: 'offer', offerType: offer.offer_type } : null
}

export type PosTermsField = 'code' | 'value' | 'productCodes' | 'minSpend' | 'buyQuantity' | 'buyCodes'

/** The field an error is shown under. */
export const POS_TERMS_ERROR_FIELD: Record<PosTermsError, PosTermsField> = {
  codeRequired: 'code', percentRange: 'value', amountPositive: 'value', productCodesRequired: 'productCodes',
  minSpendPositive: 'minSpend', quantityMin: 'buyQuantity', buyCodesRequired: 'buyCodes',
}
