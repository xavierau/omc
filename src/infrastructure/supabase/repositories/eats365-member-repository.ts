import { createServerSupabaseClient } from '../client'
import { mapRowToCoupon } from './coupon-mapper'
import type { Coupon } from '@/domain/entities/coupon'

// EATS-001 R3: every read is scoped in the query by the integration's
// restaurant; only active members are visible to the POS (spec AC-4).

export interface PosMember {
  id: string
  phone: string
  name: string | null
  pointsBalance: number
}

export type PosMemberLookup = { by: 'id'; memberId: string } | { by: 'phone'; phones: string[] }

/** Most coupons one member can show at the till. */
export const POS_COUPON_LIMIT = 50

export async function findActivePosMember(
  restaurantId: string,
  lookup: PosMemberLookup
): Promise<PosMember | null> {
  const base = createServerSupabaseClient()
    .from('members')
    .select('id, phone, name, points_balance')
    .eq('restaurant_id', restaurantId)
    .eq('status', 'active')
  const query = lookup.by === 'id' ? base.eq('id', lookup.memberId) : base.in('phone', lookup.phones)
  const { data, error } = await query.limit(1).maybeSingle()
  if (error) throw new Error(`findActivePosMember: ${error.code ?? error.message}`)
  if (!data) return null
  return {
    id: data.id as string,
    phone: data.phone as string,
    name: (data.name as string | null) ?? null,
    pointsBalance: Number(data.points_balance ?? 0),
  }
}

export async function listActiveMemberCoupons(restaurantId: string, memberId: string): Promise<Coupon[]> {
  const { data, error } = await createServerSupabaseClient()
    .from('coupons')
    .select('*')
    .eq('restaurant_id', restaurantId)
    .eq('member_id', memberId)
    .eq('is_active', true)
    .order('expires_at', { ascending: true, nullsFirst: false })
    .limit(POS_COUPON_LIMIT)
  if (error) throw new Error(`listActiveMemberCoupons: ${error.code ?? error.message}`)
  return (data ?? []).map(mapRowToCoupon)
}

/** Coupon ids this member holds a redemption for that was not rolled back. */
export async function findLiveRedemptionCouponIds(
  memberId: string,
  couponIds: string[]
): Promise<Set<string>> {
  if (couponIds.length === 0) return new Set()
  const { data, error } = await createServerSupabaseClient()
    .from('coupon_redemptions')
    .select('coupon_id')
    .eq('member_id', memberId)
    .in('coupon_id', couponIds)
    .is('rolled_back_at', null)
  if (error) throw new Error(`findLiveRedemptionCouponIds: ${error.code ?? error.message}`)
  return new Set((data ?? []).map((row) => row.coupon_id as string))
}
