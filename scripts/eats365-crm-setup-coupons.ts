// EATS-001 P1: the nine test coupons the setup script seeds for the fake test member.
// The script's own coupons are recognised by their titles (SCRIPT_TITLES) on that one
// member of that one restaurant; nothing else is ever read, changed or deleted here.
// r8: every coupon expires (the test center skips coupons without an end time), and
// --reset-coupons retires the old unused set (is_active false, expires_at now) and seeds a
// fresh one. Already-redeemed ones are left as they are: they are off coupon_list already and
// keep answering 2001 (retiring them would turn that into 2005 "no longer active").
// r10 (owner 1a): rows I-VIII store exactly the test center's offer_list / condition_list
// (main's read of its page script, 2026-12-04), validated against the YAML schema before
// the insert; IX stays the POS discount code. A default run reuses a coupon only when its
// stored lists equal the definition, so pre-r10 I-IV (no lists) are never reused.
import { isDeepStrictEqual } from 'node:util'
import { generateCouponCode } from '@/domain/value-objects/coupon-code'
import { CouponPosTermsWrite } from '@/application/eats365-crm/pos-terms'
import type { Eats365Condition, Eats365Offer } from '@/domain/eats365/pos-terms'
import type { createServerSupabaseClient } from '@/infrastructure/supabase/client'

type Db = ReturnType<typeof createServerSupabaseClient>
export interface SeededCoupon { label: string; id: string }

const DAYS = 30

interface TestCoupon {
  label: string
  title: string
  discountType: 'percentage' | 'fixed_amount' | null
  discountValue: number | null
  posDiscountCode: string | null
  offers: Eats365Offer[] | null
  conditions: Eats365Condition[] | null
}

const P1 = ['000001']

/** The test center's nine coupons. I-IV keep their pre-r10 titles so --reset-coupons retires the old ones. */
export const TEST_COUPONS: readonly TestCoupon[] = [
  row('I', 'EATS365 I 10% off', ['percentage', 10], [{ offer_type: 1, discount_percentage: 10 }]),
  row('II', 'EATS365 II 15% off', ['percentage', 15], [{ offer_type: 1, discount_percentage: 15 }],
    [{ condition_type: 1, quantity: 2, product_code_list: P1 }]),
  row('III', 'EATS365 III $20 off', ['fixed_amount', 20], [{ offer_type: 2, discount_amount: 20 }]),
  row('IV', 'EATS365 IV $25 off', ['fixed_amount', 25], [{ offer_type: 2, discount_amount: 25 }],
    [{ condition_type: 2, total_price: 100 }]),
  row('V', 'EATS365 V 20% off item', null, [{ offer_type: 3, discount_percentage: 20, product_code_list: P1 }]),
  row('VI', 'EATS365 VI 25% off item', null, [{ offer_type: 3, discount_percentage: 25, product_code_list: P1 }],
    [{ condition_type: 3, quantity: 5 }]),
  row('VII', 'EATS365 VII $10 off items', null, [{ offer_type: 4, discount_amount: 10, product_code_list: ['000001', '000002'] }]),
  row('VIII', 'EATS365 VIII free item', null, [{ offer_type: 5, product_code_list: P1 }]),
  { label: 'IX', title: 'EATS365 IX store discount', discountType: null, discountValue: null, posDiscountCode: 'ref_id', offers: null, conditions: null },
]

function row(
  label: string, title: string, own: [NonNullable<TestCoupon['discountType']>, number] | null,
  offers: Eats365Offer[], conditions: Eats365Condition[] | null = null,
): TestCoupon {
  return { label, title, discountType: own?.[0] ?? null, discountValue: own?.[1] ?? null, posDiscountCode: null, offers, conditions }
}

export const SCRIPT_TITLES = TEST_COUPONS.map((r) => r.title)

interface Owner { restaurantId: string; memberId: string }

/** Reuses the member's newest active, unused (status 'active', review N1), unexpired script coupon per title whose stored lists match; seeds the rest. */
export async function seedCoupons(db: Db, owner: Owner): Promise<SeededCoupon[]> {
  const out: SeededCoupon[] = []
  for (const row of TEST_COUPONS) {
    const existing = await db.from('coupons').select('id, pos_offer_list, pos_condition_list')
      .eq('restaurant_id', owner.restaurantId).eq('member_id', owner.memberId).eq('title', row.title)
      .eq('is_active', true).eq('status', 'active').gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
    if (existing.error) throw new Error(`coupon lookup: ${existing.error.message}`)
    const same = existing.data.find((c) => isDeepStrictEqual(c.pos_offer_list, row.offers) && isDeepStrictEqual(c.pos_condition_list, row.conditions))
    out.push({ label: row.label, id: (same?.id as string | undefined) ?? (await insertCoupon(db, owner, row)) })
  }
  return out
}

/** Retires this member's unused script coupons, then seeds a fresh set. Returns the new ids and the retired count. */
export async function resetCoupons(db: Db, owner: Owner): Promise<{ coupons: SeededCoupon[]; retired: number }> {
  const retired = await db.from('coupons')
    .update({ is_active: false, expires_at: new Date().toISOString() })
    .eq('restaurant_id', owner.restaurantId).eq('member_id', owner.memberId)
    .in('title', SCRIPT_TITLES).eq('is_active', true).eq('status', 'active')
    .select('id')
  if (retired.error) throw new Error(`coupon retire: ${retired.error.message}`)
  const coupons: SeededCoupon[] = []
  for (const row of TEST_COUPONS) coupons.push({ label: row.label, id: await insertCoupon(db, owner, row) })
  return { coupons, retired: retired.data.length }
}

/** Validates the stored lists against the YAML schema (R8), and refuses lists plus a POS code (N2), before anything is written. */
async function insertCoupon(db: Db, owner: Owner, row: TestCoupon): Promise<string> {
  const { posDiscountCode, offers, conditions } = CouponPosTermsWrite.parse({
    posDiscountCode: row.posDiscountCode, offers: row.offers, conditions: row.conditions,
  })
  const made = await db.from('coupons').insert({
    restaurant_id: owner.restaurantId, member_id: owner.memberId, type: 'promo', code: generateCouponCode(),
    status: 'active', is_active: true, is_chargeable: false, title: row.title,
    discount_type: row.discountType, discount_value: row.discountValue,
    expires_at: new Date(Date.now() + DAYS * 86_400_000).toISOString(),
    pos_discount_code: posDiscountCode, pos_offer_list: offers, pos_condition_list: conditions,
  }).select('id').single()
  if (made.error) throw new Error(`coupon create: ${made.error.message}`)
  return made.data.id as string
}
