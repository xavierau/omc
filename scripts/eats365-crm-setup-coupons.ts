// EATS-001 P1: the five test coupons the setup script seeds for the fake test member.
// The script's own coupons are recognised by their titles (SCRIPT_TITLES) on that one
// member of that one restaurant; nothing else is ever read, changed or deleted here.
// r8: every coupon expires (the test center skips coupons without an end time), and
// --reset-coupons retires the old unused set (is_active false, expires_at now) and seeds a
// fresh one. Already-redeemed ones are left as they are: they are off coupon_list already and
// keep answering 2001 (retiring them would turn that into 2005 "no longer active").
import { generateCouponCode } from '@/domain/value-objects/coupon-code'
import type { createServerSupabaseClient } from '@/infrastructure/supabase/client'

type Db = ReturnType<typeof createServerSupabaseClient>
export interface SeededCoupon { label: string; id: string }

const DAYS = 30

const ROWS = [
  { label: 'I', title: 'EATS365 I 10% off', discountType: 'percentage', discountValue: 10, posDiscountCode: null },
  { label: 'II', title: 'EATS365 II 15% off', discountType: 'percentage', discountValue: 15, posDiscountCode: null },
  { label: 'III', title: 'EATS365 III $20 off', discountType: 'fixed_amount', discountValue: 20, posDiscountCode: null },
  { label: 'IV', title: 'EATS365 IV $25 off', discountType: 'fixed_amount', discountValue: 25, posDiscountCode: null },
  { label: 'IX', title: 'EATS365 IX store discount', discountType: null, discountValue: null, posDiscountCode: 'ref_id' },
] as const

export const SCRIPT_TITLES = ROWS.map((r) => r.title)

interface Owner { restaurantId: string; memberId: string }

/** Reuses the member's newest active, unexpired script coupon per title; seeds the missing ones. */
export async function seedCoupons(db: Db, owner: Owner): Promise<SeededCoupon[]> {
  const out: SeededCoupon[] = []
  for (const row of ROWS) {
    const existing = await db.from('coupons').select('id')
      .eq('restaurant_id', owner.restaurantId).eq('member_id', owner.memberId).eq('title', row.title)
      .eq('is_active', true).gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (existing.error) throw new Error(`coupon lookup: ${existing.error.message}`)
    out.push({ label: row.label, id: (existing.data?.id as string | undefined) ?? (await insertCoupon(db, owner, row)) })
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
  for (const row of ROWS) coupons.push({ label: row.label, id: await insertCoupon(db, owner, row) })
  return { coupons, retired: retired.data.length }
}

async function insertCoupon(db: Db, owner: Owner, row: (typeof ROWS)[number]): Promise<string> {
  const made = await db.from('coupons').insert({
    restaurant_id: owner.restaurantId, member_id: owner.memberId, type: 'promo', code: generateCouponCode(),
    status: 'active', is_active: true, is_chargeable: false, title: row.title,
    discount_type: row.discountType, discount_value: row.discountValue,
    expires_at: new Date(Date.now() + DAYS * 86_400_000).toISOString(),
    pos_discount_code: row.posDiscountCode,
  }).select('id').single()
  if (made.error) throw new Error(`coupon create: ${made.error.message}`)
  return made.data.id as string
}
