import { createServerSupabaseClient } from '../client'

/**
 * WAQ-019 (#292): phones whose LATEST marketing consent row (captured_at DESC)
 * is opted_out, for one restaurant. The rule lives in SQL (migration 117,
 * `marketing_opted_out_phones`) next to the trigger that enforces it on insert
 * (`consent_partner_guard`), so the import preview, the import commit and the
 * database guard cannot drift apart. The RPC returns one TEXT[] (no PostgREST
 * row cap) and takes the phones in the POST body (no URL-length limit).
 * An RPC error THROWS: "nobody opted out" is never a fallback.
 */
export const OPT_OUT_LOOKUP_CHUNK = 1000

export async function findOptedOutMarketingPhones(
  restaurantId: string,
  phones: string[]
): Promise<Set<string>> {
  const out = new Set<string>()
  for (let i = 0; i < phones.length; i += OPT_OUT_LOOKUP_CHUNK) {
    const { data, error } = await createServerSupabaseClient().rpc('marketing_opted_out_phones', {
      p_restaurant_id: restaurantId,
      p_phones: phones.slice(i, i + OPT_OUT_LOOKUP_CHUNK),
    })
    if (error) throw new Error(`findOptedOutMarketingPhones: ${error.code ?? error.message}`)
    for (const phone of (data ?? []) as string[]) out.add(phone)
  }
  return out
}
