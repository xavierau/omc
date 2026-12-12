import { createServerSupabaseClient } from '../client'

// getMembers + its list-query types live in member-list-query.ts (keeps this
// file within the 150-line budget); re-exported so existing importers still work.
export { getMembers } from './member-list-query'
export type { MemberRow, MemberTagLite, MemberListParams, MemberListResult } from './member-list-query'

export type PreferredLanguageCode = 'en' | 'zh_hk'

export async function adjustMemberPoints(
  memberId: string,
  delta: number,
  options?: { rejectNegative?: boolean }
): Promise<number> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase.rpc('adjust_member_points', {
    p_member_id: memberId,
    p_delta: delta,
    p_reject_negative: options?.rejectNegative ?? false,
  })

  if (error) {
    if (error.message.includes('Insufficient points')) {
      throw new Error('Insufficient points balance')
    }
    if (error.message.includes('Member not found')) {
      throw new Error('Member not found')
    }
    throw new Error(`adjustMemberPoints: ${error.message}`)
  }

  return data as number
}

export async function updateMemberLastVisit(memberId: string): Promise<void> {
  const supabase = createServerSupabaseClient()
  const { error } = await supabase
    .from('members')
    .update({ last_visit_at: new Date().toISOString() })
    .eq('id', memberId)
  if (error) throw new Error(`updateMemberLastVisit: ${error.message}`)
}

export async function findMemberByIdAndRestaurant(
  restaurantId: string,
  memberId: string
): Promise<{ id: string; pointsBalance: number } | null> {
  const supabase = createServerSupabaseClient()
  const { data, error } = await supabase
    .from('members')
    .select('id, points_balance')
    .eq('id', memberId)
    .eq('restaurant_id', restaurantId)
    .single()
  if (error || !data) return null
  return { id: data.id, pointsBalance: data.points_balance }
}

export async function findMemberByPhone(
  restaurantId: string,
  phone: string
): Promise<{
  id: string
  name: string | null
  pointsBalance: number
  preferredLanguage: string | null
} | null> {
  const supabase = createServerSupabaseClient()
  const { data } = await supabase
    .from('members')
    .select('id, name, points_balance, preferred_language')
    .eq('restaurant_id', restaurantId)
    .eq('phone', phone)
    .single()

  if (!data) return null
  return {
    id: data.id,
    // Selected so the contact-us notification can name a customer we already
    // know: a web-form submission has no WhatsApp profile name to fall back
    // on, and reporting "(未提供)" for an existing member is simply wrong.
    name: (data.name as string | null) ?? null,
    pointsBalance: data.points_balance,
    preferredLanguage: (data.preferred_language as string | null) ?? null,
  }
}

/**
 * BOOK-008 r1 F7: the member id for this phone at this restaurant, or null when
 * there is none; a DB error THROWS (findMemberByPhone reads it as "no member").
 * Used by the poppy-promotion link, which logs the failure; never creates one.
 */
export async function findMemberIdByPhoneStrict(restaurantId: string, phone: string): Promise<string | null> {
  const { data, error } = await createServerSupabaseClient()
    .from('members')
    .select('id')
    .eq('restaurant_id', restaurantId)
    .eq('phone', phone)
    .maybeSingle()
  if (error) throw new Error(`findMemberIdByPhoneStrict: ${error.code}`)
  return (data?.id as string | undefined) ?? null
}

/**
 * Tenant-scoped lookup of a single member's preferred-language code. Used by
 * the receipt-processing flow (which only has the memberId in context) to
 * localize the confirmation prompt and rejection reasons.
 *
 * Returns `null` when the member does not exist, the restaurant scope does
 * not match, or the member has not expressed a language preference.
 */
export async function getMemberPreferredLanguage(
  memberId: string,
  restaurantId: string
): Promise<string | null> {
  const supabase = createServerSupabaseClient()
  const { data } = await supabase
    .from('members')
    .select('preferred_language')
    .eq('id', memberId)
    .eq('restaurant_id', restaurantId)
    .single()
  if (!data) return null
  return (data.preferred_language as string | null) ?? null
}

export async function updateMemberPreferredLanguage(
  memberId: string,
  restaurantId: string,
  code: PreferredLanguageCode
): Promise<void> {
  const supabase = createServerSupabaseClient()
  const { error } = await supabase
    .from('members')
    .update({ preferred_language: code })
    .eq('id', memberId)
    .eq('restaurant_id', restaurantId)
  if (error) {
    throw new Error(`updateMemberPreferredLanguage: ${error.message}`)
  }
}

/**
 * Silent-detection variant. Only writes when preferred_language is still null
 * — guards against TOCTOU races where two concurrent inbounds from the same
 * new member both try to persist a detected script. The `restaurant_id`
 * clause is defense-in-depth against a mismatched `memberId` crossing
 * tenants.
 */
export async function setMemberPreferredLanguageIfUnset(
  memberId: string,
  restaurantId: string,
  code: PreferredLanguageCode
): Promise<void> {
  const supabase = createServerSupabaseClient()
  const { error } = await supabase
    .from('members')
    .update({ preferred_language: code })
    .eq('id', memberId)
    .eq('restaurant_id', restaurantId)
    .is('preferred_language', null)
  if (error) {
    throw new Error(`setMemberPreferredLanguageIfUnset: ${error.message}`)
  }
}


// WAQ-015: members.status is ('active','unsubscribed') (001). 'unsubscribed'
// now means "opted out of marketing" — the diner is still a member.
export type MemberStatus = 'active' | 'unsubscribed'

/** Tenant-scoped status read; a DB error THROWS (never "no member"). */
export async function findMemberStatus(
  restaurantId: string,
  memberId: string
): Promise<MemberStatus | null> {
  const { data, error } = await createServerSupabaseClient()
    .from('members')
    .select('status')
    .eq('id', memberId)
    .eq('restaurant_id', restaurantId)
    .maybeSingle()
  if (error) throw new Error(`findMemberStatus: ${error.message}`)
  return (data?.status as MemberStatus | undefined) ?? null
}

/**
 * WAQ-015: guarded unsubscribed → active flip, only from the diner's own
 * START/JOIN keyword. True iff this call changed the row (idempotent).
 */
export async function reactivateMember(
  restaurantId: string,
  memberId: string
): Promise<boolean> {
  const { count, error } = await createServerSupabaseClient()
    .from('members')
    .update({ status: 'active' }, { count: 'exact' })
    .eq('id', memberId)
    .eq('restaurant_id', restaurantId)
    .eq('status', 'unsubscribed')
  if (error) throw new Error(`reactivateMember: ${error.message}`)
  return (count ?? 0) > 0
}
