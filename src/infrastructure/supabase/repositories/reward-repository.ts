import { createServerSupabaseClient } from '../client'
import { Reward } from '@/domain/entities/reward'

export interface CreateRewardParams {
  restaurantId: string
  name: string
  pointsCost: number
  discountType: 'percentage' | 'fixed_amount'
  discountValue: number
  couponExpiryDays?: number
  sortOrder?: number
}

function mapRowToReward(row: Record<string, unknown>): Reward {
  return {
    id: row.id as string,
    restaurantId: row.restaurant_id as string,
    name: row.name as string,
    pointsCost: Number(row.points_cost),
    discountType: row.discount_type as Reward['discountType'],
    discountValue: Number(row.discount_value),
    couponExpiryDays: Number(row.coupon_expiry_days),
    isActive: row.is_active as boolean,
    sortOrder: Number(row.sort_order),
  }
}

export async function listActiveRewards(
  restaurantId: string
): Promise<Reward[]> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('rewards')
    .select('*')
    .eq('restaurant_id', restaurantId)
    .eq('is_active', true)
    .order('sort_order', { ascending: true })

  if (error) throw new Error(`listActiveRewards: ${error.message}`)
  return (data ?? []).map(mapRowToReward)
}

/**
 * Cheap existence check for the fallback menu (REPLY-002): does this restaurant
 * have any active reward? Uses a head+count query — no rows fetched. On error,
 * returns true so the "View Rewards" option is NOT hidden: showing a possibly
 * working option is safer than hiding it on a transient failure (no regression).
 */
export async function hasActiveRewards(restaurantId: string): Promise<boolean> {
  try {
    const supabase = createServerSupabaseClient()
    const { count, error } = await supabase
      .from('rewards')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId)
      .eq('is_active', true)

    if (error) return true
    return (count ?? 0) > 0
  } catch {
    // Webhook hot path: never throw. On any failure, show the option rather than
    // hide a possibly-working one (no regression to today's menu).
    return true
  }
}

export async function getRewardById(
  id: string
): Promise<Reward | null> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('rewards').select('*').eq('id', id).single()

  if (error || !data) return null
  return mapRowToReward(data)
}

export async function createReward(
  params: CreateRewardParams
): Promise<Reward> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('rewards')
    .insert({
      restaurant_id: params.restaurantId,
      name: params.name,
      points_cost: params.pointsCost,
      discount_type: params.discountType,
      discount_value: params.discountValue,
      coupon_expiry_days: params.couponExpiryDays ?? 30,
      sort_order: params.sortOrder ?? 0,
    })
    .select('*')
    .single()

  if (error || !data) throw new Error(`createReward: ${error?.message}`)
  return mapRowToReward(data)
}

// Scoped by restaurant: an id from another tenant matches no row → null.
export async function updateReward(
  id: string,
  restaurantId: string,
  changes: Partial<Omit<Reward, 'id' | 'restaurantId'>>
): Promise<Reward | null> {
  const supabase = createServerSupabaseClient()
  const update: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  }

  if (changes.name !== undefined) update.name = changes.name
  if (changes.pointsCost !== undefined) update.points_cost = changes.pointsCost
  if (changes.discountType !== undefined) update.discount_type = changes.discountType
  if (changes.discountValue !== undefined) update.discount_value = changes.discountValue
  if (changes.couponExpiryDays !== undefined) update.coupon_expiry_days = changes.couponExpiryDays
  if (changes.isActive !== undefined) update.is_active = changes.isActive
  if (changes.sortOrder !== undefined) update.sort_order = changes.sortOrder

  const { data, error } = await supabase
    .from('rewards').update(update)
    .eq('id', id).eq('restaurant_id', restaurantId)
    .select('*').maybeSingle()

  if (error) throw new Error(`updateReward: ${error.message}`)
  return data ? mapRowToReward(data) : null
}
