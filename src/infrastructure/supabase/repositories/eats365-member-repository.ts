import { createServerSupabaseClient } from '../client'
import { mapRowToCoupon } from './coupon-mapper'
import type { Coupon } from '@/domain/entities/coupon'

// EATS-001 R3: every read is scoped in the query by the integration's
// restaurant. WAQ-019 (#291): no members.status filter. 'unsubscribed' means
// opted out of marketing only (owner rule 2026-12-10, WAQ-015), so the diner
// keeps their points and coupons at the till.

export interface PosMember {
  id: string
  phone: string
  name: string | null
  pointsBalance: number
}

export type PosMemberLookup = { by: 'id'; memberId: string } | { by: 'phone'; phones: string[] }

/** Most coupons one member can show at the till. */
export const POS_COUPON_LIMIT = 50

export async function findPosMember(
  restaurantId: string,
  lookup: PosMemberLookup
): Promise<PosMember | null> {
  const base = createServerSupabaseClient()
    .from('members')
    .select('id, phone, name, points_balance, joined_at')
    .eq('restaurant_id', restaurantId)
  // (restaurant_id, phone) is unique, so at most one row per phone form. Ordered for a stable
  // tie-break; then the first listed form (the '+' one) wins (review G5).
  const query = lookup.by === 'id'
    ? base.eq('id', lookup.memberId).limit(1)
    : base.in('phone', lookup.phones).order('joined_at', { ascending: true }).order('id', { ascending: true }).limit(lookup.phones.length)
  const { data, error } = await query
  if (error) throw new Error(`findPosMember: ${error.code ?? error.message}`)
  const rows = (data ?? []) as Array<Record<string, unknown>>
  return toPosMember(lookup.by === 'phone' ? pickPhoneMatch(rows, lookup.phones) : rows[0])
}

function pickPhoneMatch(rows: Array<Record<string, unknown>>, phones: string[]): Record<string, unknown> | undefined {
  for (const phone of phones) {
    const row = rows.find((r) => r.phone === phone)
    if (row) return row
  }
  return rows[0]
}

function toPosMember(row: Record<string, unknown> | undefined): PosMember | null {
  if (!row) return null
  return {
    id: row.id as string,
    phone: row.phone as string,
    name: (row.name as string | null) ?? null,
    pointsBalance: Number(row.points_balance ?? 0),
  }
}

/** A coupon with its stored Eats365 offer / condition lists as stored (r10, migration 105); unvalidated. */
export interface PosCoupon {
  coupon: Coupon
  posTerms: { offers: unknown; conditions: unknown }
}

/**
 * Up to POS_COUPON_LIMIT coupons the till could redeem for this member, soonest expiry first.
 * The RPC filters for redeemability before it limits (review G3), with the same rules as
 * eats365_redeem_coupon, live redemptions included.
 */
export async function listRedeemableMemberCoupons(restaurantId: string, memberId: string): Promise<PosCoupon[]> {
  const { data, error } = await createServerSupabaseClient().rpc('eats365_member_coupons', {
    p_restaurant_id: restaurantId, p_member_id: memberId, p_limit: POS_COUPON_LIMIT,
  })
  if (error) throw new Error(`listRedeemableMemberCoupons: ${error.code ?? error.message}`)
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    coupon: mapRowToCoupon(row),
    posTerms: { offers: row.pos_offer_list, conditions: row.pos_condition_list },
  }))
}
