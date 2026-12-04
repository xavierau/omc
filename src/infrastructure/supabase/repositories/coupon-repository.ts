import { createServerSupabaseClient } from '../client'
import { Coupon } from '@/domain/entities/coupon'
import { mapRowToCoupon, CreateCouponParams, ListCouponsParams, ListCouponsResult } from './coupon-mapper'

export type { CreateCouponParams, ListCouponsParams, ListCouponsResult }

// Re-export coupon factories for ergonomic imports — implementation lives in
// coupon-factory.ts to keep this file under the 150-line limit.
export { createWelcomeCoupon, createCampaignCoupon } from './coupon-factory'

export async function createCoupon(params: CreateCouponParams): Promise<Coupon> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('coupons')
    .insert({
      restaurant_id: params.restaurantId,
      type: params.type,
      code: params.code,
      status: 'active',
      member_id: params.memberId ?? null,
      expires_at: params.expiresAt ?? null,
      discount_type: params.discountType ?? null,
      discount_value: params.discountValue ?? null,
      max_uses: params.maxUses ?? null,
      is_active: true,
      is_chargeable: params.isChargeable ?? true,
      title: params.title ?? null,
      description: params.description ?? null,
      campaign_id: params.campaignId ?? null,
      // WONB-020 r4 H2: sent only when true, so every other insert is unchanged.
      ...(params.welcomeOffer ? { welcome_offer: true } : {}),
    })
    .select('*')
    .single()

  if (error || !data) {
    // Preserve the pg SQLSTATE so callers can classify a unique violation
    // (23505) by code, not brittle message text — see isCouponUniqueViolation.
    const wrapped = new Error(`createCoupon: ${error?.message}`) as Error & {
      code?: string
    }
    if (error?.code) wrapped.code = error.code
    throw wrapped
  }
  return mapRowToCoupon(data)
}

export async function findCouponById(id: string): Promise<Coupon | null> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('coupons').select('*').eq('id', id).single()

  if (error || !data) return null
  return mapRowToCoupon(data)
}

// Tenant-scoped lookup for dashboard routes: another restaurant's id → null.
export async function findCouponByIdForRestaurant(
  id: string,
  restaurantId: string
): Promise<Coupon | null> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('coupons').select('*')
    .eq('id', id).eq('restaurant_id', restaurantId).maybeSingle()

  if (error || !data) return null
  return mapRowToCoupon(data)
}

export async function findCouponByCode(code: string): Promise<Coupon | null> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('coupons').select('*').eq('code', code.toUpperCase()).single()

  if (error || !data) return null
  return mapRowToCoupon(data)
}

// CAMP-001: idempotency lookup for the lazy claim flow. A campaign-broadcast
// coupon is a `promo` row keyed by (restaurant, campaign, member); at most one
// should exist (enforced by the partial unique index in migration 053).
export async function findCouponByMemberAndCampaign(
  restaurantId: string,
  memberId: string,
  campaignId: string
): Promise<Coupon | null> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('coupons')
    .select('*')
    .eq('restaurant_id', restaurantId)
    .eq('member_id', memberId)
    .eq('campaign_id', campaignId)
    .eq('type', 'promo')
    .maybeSingle()

  if (error) throw new Error(`findCouponByMemberAndCampaign: ${error.message}`)
  return data ? mapRowToCoupon(data) : null
}

// INT-001 WI-4 (OD-15): idempotency lookup for the campaign-less welcome
// mint. `mint-welcome-coupon-idempotent.ts` checks here BEFORE calling
// `createWelcomeCoupon` as the primary (normal-retry) idempotency path; a
// genuine concurrent race is now also caught at the DB level by
// `uniq_coupons_welcome_member` (migration 076, WI-14 G-2 — `type='welcome'`
// mirrors `uniq_coupon_campaign_member` on type='promo' from migration 053),
// which the caller's catch-and-re-select recovers from. Most recent first:
// a member should only ever have one, but this is the safe read if that
// invariant is ever violated.
export async function findWelcomeCouponByMember(
  restaurantId: string,
  memberId: string
): Promise<Coupon | null> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('coupons')
    .select('*')
    .eq('restaurant_id', restaurantId)
    .eq('member_id', memberId)
    .eq('type', 'welcome')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) throw new Error(`findWelcomeCouponByMember: ${error.message}`)
  return data ? mapRowToCoupon(data) : null
}

// WONB-020 r1 F2 / r2 G3 / r4 H2: the member's most recent welcome offer --
// a `welcome` coupon or one marked welcome_offer at mint (migration 090),
// which holds when its campaign is later deleted or retyped; plus, as before,
// a coupon of ANY of the restaurant's welcome-type campaigns (covers mints
// that don't set the mark). Two tenant-scoped queries; throws on a DB error
// so the caller can decide which way to fail.
export async function findLatestWelcomeOfferCode(
  restaurantId: string,
  memberId: string
): Promise<string | null> {
  const supabase = createServerSupabaseClient()
  const [plain, viaCampaign] = await Promise.all([
    supabase
      .from('coupons')
      .select('code, created_at')
      .eq('restaurant_id', restaurantId)
      .eq('member_id', memberId)
      .or('type.eq.welcome,welcome_offer.is.true')
      .order('created_at', { ascending: false })
      .limit(1),
    supabase
      .from('coupons')
      .select('code, created_at, campaigns!inner(type)')
      .eq('restaurant_id', restaurantId)
      .eq('member_id', memberId)
      .eq('campaigns.type', 'welcome')
      .eq('campaigns.restaurant_id', restaurantId)
      .order('created_at', { ascending: false })
      .limit(1),
  ])

  const error = plain.error ?? viaCampaign.error
  if (error) throw new Error(`findLatestWelcomeOfferCode: ${error.message}`)
  const rows: Array<{ code: string; created_at: string }> = [...(plain.data ?? []), ...(viaCampaign.data ?? [])]
  rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  return rows[0]?.code ?? null
}

export async function hasWelcomeCoupon(restaurantId: string, memberId: string): Promise<boolean> {
  return (await findLatestWelcomeOfferCode(restaurantId, memberId)) !== null
}

export async function listCoupons(params: ListCouponsParams): Promise<ListCouponsResult> {
  const supabase = createServerSupabaseClient()
  const { restaurantId, page, pageSize, type, isActive } = params
  const from = (page - 1) * pageSize

  let query = supabase.from('coupons').select('*', { count: 'exact' })
    .eq('restaurant_id', restaurantId)
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1)

  if (type) query = query.eq('type', type)
  if (isActive !== undefined) query = query.eq('is_active', isActive)

  const { data, error, count } = await query
  if (error) throw new Error(`listCoupons: ${error.message}`)

  return { coupons: (data ?? []).map(mapRowToCoupon), total: count ?? 0 }
}

export type CouponChanges = Partial<Pick<Coupon, 'description' | 'discountType' | 'discountValue' | 'maxUses' | 'expiresAt' | 'isActive'>>

function toCouponUpdate(changes: CouponChanges): Record<string, unknown> {
  const update: Record<string, unknown> = {}
  if (changes.description !== undefined) update.description = changes.description
  if (changes.discountType !== undefined) update.discount_type = changes.discountType
  if (changes.discountValue !== undefined) update.discount_value = changes.discountValue
  if (changes.maxUses !== undefined) update.max_uses = changes.maxUses
  if (changes.expiresAt !== undefined) update.expires_at = changes.expiresAt
  if (changes.isActive !== undefined) update.is_active = changes.isActive
  return update
}

export async function updateCoupon(
  id: string,
  changes: CouponChanges
): Promise<Coupon> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('coupons').update(toCouponUpdate(changes)).eq('id', id).select('*').single()

  if (error || !data) throw new Error(`updateCoupon: ${error?.message}`)
  return mapRowToCoupon(data)
}

// Tenant-scoped update for dashboard routes: another restaurant's id matches
// no row, so nothing changes and the caller gets null.
export async function updateCouponForRestaurant(
  id: string,
  restaurantId: string,
  changes: CouponChanges
): Promise<Coupon | null> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('coupons').update(toCouponUpdate(changes))
    .eq('id', id).eq('restaurant_id', restaurantId)
    .select('*').maybeSingle()

  if (error) throw new Error(`updateCouponForRestaurant: ${error.message}`)
  return data ? mapRowToCoupon(data) : null
}

export async function incrementCouponUses(couponId: string): Promise<void> {
  const supabase = createServerSupabaseClient()
  const { error } = await supabase.rpc('increment_coupon_uses', {
    coupon_id_param: couponId,
  })

  if (error) throw new Error(`incrementCouponUses: ${error.message}`)
}

export async function decrementCouponUses(couponId: string): Promise<void> {
  const supabase = createServerSupabaseClient()
  const { error } = await supabase.rpc('decrement_coupon_uses', {
    coupon_id_param: couponId,
  })

  if (error) throw new Error(`decrementCouponUses: ${error.message}`)
}

export async function redeemCoupon(couponId: string): Promise<void> {
  const supabase = createServerSupabaseClient()
  const { error } = await supabase
    .from('coupons')
    .update({ status: 'redeemed', redeemed_at: new Date().toISOString() })
    .eq('id', couponId)

  if (error) throw new Error(`redeemCoupon: ${error.message}`)
}
