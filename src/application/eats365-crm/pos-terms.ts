import { z } from 'zod'
import { MAX_FINAL_PRICE } from '@/domain/eats365/points'
import { NO_POS_TERMS, type Eats365Condition, type Eats365Offer, type PosTerms, type StoredPosTerms } from '@/domain/eats365/pos-terms'
import { logEats365 } from './log'

// EATS-001 r10 (owner 1a), threat R5 R8: a coupon's stored Eats365 offer_list and
// condition_list, checked against the coupon_list item schema of
// docs.eats365pos.net/yaml/api.yaml (/member/query). Strict objects: only the
// YAML's fields for that type, so a stored value can never carry anything else
// into the response. Used on write (setup script) and on read (member/query).

const percentage = z.number().finite().gt(0).max(100)
const amount = z.number().finite().gt(0).max(MAX_FINAL_PRICE)
const count = z.number().int().min(1).max(10_000)
const productCodes = z.array(z.string().min(1).max(64)).min(1).max(100)

const Offer = z.discriminatedUnion('offer_type', [
  z.strictObject({ offer_type: z.literal(1), discount_percentage: percentage }),
  z.strictObject({ offer_type: z.literal(2), discount_amount: amount }),
  z.strictObject({ offer_type: z.literal(3), discount_percentage: percentage, product_code_list: productCodes }),
  z.strictObject({ offer_type: z.literal(4), discount_amount: amount, product_code_list: productCodes }),
  z.strictObject({ offer_type: z.literal(5), product_code_list: productCodes }),
  z.strictObject({ offer_type: z.literal(6), discount_amount: amount, product_code_list: productCodes.optional() }),
])

const Condition = z.discriminatedUnion('condition_type', [
  z.strictObject({ condition_type: z.literal(1), quantity: count, product_code_list: productCodes }),
  z.strictObject({ condition_type: z.literal(2), total_price: amount }),
  z.strictObject({ condition_type: z.literal(3), quantity: count }),
  z.strictObject({
    condition_type: z.literal(4), min_party_size: count,
    has_max_party_size: z.boolean().optional(), max_party_size: count.optional(),
  }),
])

/** At least one offer: a stored empty list would leave the till nothing to apply. */
export const PosOfferList = z.array(Offer).min(1).max(10) satisfies z.ZodType<Eats365Offer[]>
/** Conditions are AND-ed; an empty list means none. */
export const PosConditionList = z.array(Condition).max(10) satisfies z.ZodType<Eats365Condition[]>

export interface RawPosTerms { offers: unknown; conditions: unknown }

/** Validates one coupon's stored lists; an invalid one becomes null and is logged by coupon id only. */
export function parseStoredPosTerms(couponId: string, raw: RawPosTerms): StoredPosTerms {
  return {
    offers: parseOrDrop(PosOfferList, raw.offers, couponId, 'pos_offer_list'),
    conditions: parseOrDrop(PosConditionList, raw.conditions, couponId, 'pos_condition_list'),
  }
}

function parseOrDrop<T>(schema: z.ZodType<T>, value: unknown, couponId: string, column: string): T | null {
  if (value === null || value === undefined) return null
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  logEats365('member/query', { status: 'stored_invalid', coupon: couponId, column })
  return null
}

/**
 * EATS-003 r2 (review S2, threat R2 size caps): the code the till receives verbatim as discount_code.
 * Trimmed, 1..64 characters, no control characters. api.yaml gives discount_code no length limit.
 */
const discountCode = z.string().trim().min(1).max(64).regex(/^\P{Cc}+$/u, 'control characters are not allowed')

/**
 * Review N2 (r11): the POS terms one coupon is written with. A stored offer list and a POS discount
 * code are refused together, so the till is never handed two discounts; the DB CHECK
 * coupons_pos_offer_list_or_discount_code (migration 105) holds the same rule.
 */
export const CouponPosTermsWrite = z.strictObject({
  posDiscountCode: discountCode.nullable(),
  offers: PosOfferList.nullable(),
  conditions: PosConditionList.nullable(),
}).refine((t) => t.offers === null || t.posDiscountCode === null, {
  message: 'a coupon carries a stored offer list or a POS discount code, not both',
  path: ['offers'],
})

export type PosTermsInput = { ok: true; terms: PosTerms } | { ok: false; message: string }

/**
 * EATS-003 (threat R2): till terms sent by the dashboard reward and coupon forms. null clears
 * them. An empty condition list is stored as none; a blank discount code is refused (r2).
 */
export function parsePosTermsInput(raw: unknown): PosTermsInput {
  if (raw === null) return { ok: true, terms: NO_POS_TERMS }
  const parsed = CouponPosTermsWrite.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, message: `posTerms${issue.path.map((k) => `.${String(k)}`).join('')}: ${issue.message}` }
  }
  const { posDiscountCode, offers, conditions } = parsed.data
  return { ok: true, terms: { posDiscountCode, offers, conditions: conditions?.length ? conditions : null } }
}

/** A stored row's terms for the dashboard and for minting; a list that fails the schema reads as none. */
export function readPosTerms(raw: { code: unknown; offers: unknown; conditions: unknown }): PosTerms {
  const offers = raw.offers == null ? null : PosOfferList.safeParse(raw.offers)
  const conditions = raw.conditions == null ? null : PosConditionList.safeParse(raw.conditions)
  return {
    posDiscountCode: typeof raw.code === 'string' && raw.code.trim() ? raw.code.trim() : null,
    offers: offers?.success ? offers.data : null,
    conditions: conditions?.success && conditions.data.length ? conditions.data : null,
  }
}
