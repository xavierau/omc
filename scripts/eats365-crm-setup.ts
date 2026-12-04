// EATS-001 P1 (spec AC-11, threat R1 R2 R12): set up an Eats365 Third-Party CRM
// integration on a LOCAL Supabase for the Eats365 developer-portal test center.
//
//   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<local> \
//     npx tsx scripts/eats365-crm-setup.ts --restaurant <slug> --phone <fake +852 number> [--create | --reset-coupons]
//
// --phone is the fake test member's number (no default, so no plausible real number lives
// in this public repo); it is only stored locally and never messaged (R4).
// Default: prints the SID and the Key ONCE (only the Key's SHA-256 is stored; copy it into
// the test center now, it cannot be shown again). Seeds a fake test member with the
// test center's nine coupons I-IX (r10: I-VIII with its exact offer_list / condition_list,
// IX the POS discount code `ref_id`; scripts/eats365-crm-setup-coupons.ts), each
// expiring in 30 days. Re-running creates a NEW integration (new SID + Key) and reuses
// the member and its active coupons.
// --reset-coupons (r8): for the existing integration and test member, retires the
// script's own unused coupons of that member (redeemed ones stay redeemed) and seeds nine
// fresh ones. Mints and prints no Key. Never deletes a row.
// Refuses (exit 2, writes nothing) unless every Supabase URL in env is local.
import './load-env'
import { parseArgs } from 'node:util'
import { localSupabaseUrl } from './eats365-crm-setup-guard'
import { resetCoupons, seedCoupons, type SeededCoupon } from './eats365-crm-setup-coupons'

function refuseUnlessLocal(): void {
  const urls = [process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_URL].filter((u) => u !== undefined)
  const remote = urls.filter((u) => !localSupabaseUrl(u))
  if (urls.length > 0 && remote.length === 0) return
  const hosts = remote.map((u) => { try { return new URL(u!).hostname } catch { return '(unparsable)' } })
  console.error(`Refusing: Supabase is not local (${hosts.join(', ') || 'unset'}). EATS-001 P1 runs on local Supabase only.`)
  process.exit(2)
}

function options() {
  const { values } = parseArgs({
    options: {
      restaurant: { type: 'string' },
      create: { type: 'boolean', default: false },
      'reset-coupons': { type: 'boolean', default: false },
      phone: { type: 'string' },
    },
  })
  const reset = values['reset-coupons'] === true
  if (!values.restaurant || !values.phone || (reset && values.create)) {
    console.error('Usage: eats365-crm-setup.ts --restaurant <slug> --phone <fake +852 number> [--create | --reset-coupons]')
    process.exit(1)
  }
  return { slug: values.restaurant, create: values.create === true, reset, phone: values.phone }
}

async function main(): Promise<void> {
  refuseUnlessLocal()
  const opts = options()
  const { createServerSupabaseClient } = await import('@/infrastructure/supabase/client')
  const db = createServerSupabaseClient()
  if (opts.reset) return resetTestCoupons(db, opts)

  const { createEats365Integration } = await import('@/application/eats365-crm/create-integration')
  const restaurant = await findOrCreateRestaurant(db, opts.slug, opts.create)
  const memberId = await findOrCreateMember(db, restaurant.id, opts.phone)
  const coupons = await seedCoupons(db, { restaurantId: restaurant.id, memberId })
  const { sid, key } = await createEats365Integration(restaurant.id, 'Eats365 POS (P1 test)')

  printHeader(restaurant, memberId, opts.phone, coupons)
  console.log(`SID: ${sid}`)
  console.log(`Key (shown once, store it in the test center now): ${key}`)
}

type Db = ReturnType<typeof import('@/infrastructure/supabase/client').createServerSupabaseClient>

/** r8: a fresh coupon set for the existing integration's test member; no new Key. */
async function resetTestCoupons(db: Db, opts: { slug: string; phone: string }): Promise<void> {
  const restaurant = await findOrCreateRestaurant(db, opts.slug, false)
  const sids = await activeEats365Sids(db, restaurant.id)
  if (sids.length === 0) throw new Error(`No active Eats365 integration for "${opts.slug}" (run without --reset-coupons first)`)
  const member = await db.from('members').select('id').eq('restaurant_id', restaurant.id).eq('phone', opts.phone).maybeSingle()
  if (member.error) throw new Error(`member lookup: ${member.error.message}`)
  if (!member.data) throw new Error(`No test member with that phone in "${opts.slug}" (run without --reset-coupons first)`)
  const memberId = member.data.id as string
  const { coupons, retired } = await resetCoupons(db, { restaurantId: restaurant.id, memberId })
  printHeader(restaurant, memberId, opts.phone, coupons)
  console.log(`Retired ${retired} unused earlier test coupon(s) of this member (inactive and expired, not deleted)`)
  console.log(`SID unchanged, Key unchanged: ${sids.join(', ')}`)
}

function printHeader(restaurant: { id: string; name: string }, memberId: string, phone: string, coupons: SeededCoupon[]): void {
  console.log(`Restaurant: ${restaurant.name} (${restaurant.id})`)
  console.log(`Test member: ${memberId} phone ${phone}`)
  for (const c of coupons) console.log(`Coupon ${c.label}: ${c.id}`)
}

async function activeEats365Sids(db: Db, restaurantId: string): Promise<string[]> {
  const found = await db.from('pos_integrations').select('id')
    .eq('restaurant_id', restaurantId).eq('provider', 'eats365').eq('status', 'active')
  if (found.error) throw new Error(`integration lookup: ${found.error.message}`)
  return found.data.map((r) => r.id as string)
}

async function findOrCreateRestaurant(db: Db, slug: string, create: boolean): Promise<{ id: string; name: string }> {
  const found = await db.from('restaurants').select('id, name').eq('slug', slug).maybeSingle()
  if (found.error) throw new Error(`restaurant lookup: ${found.error.message}`)
  if (found.data) return found.data as { id: string; name: string }
  if (!create) throw new Error(`No restaurant with slug "${slug}" (pass --create to make a fake one)`)
  const made = await db.from('restaurants')
    .insert({ name: 'Eats365 Test Kitchen', slug, whatsapp_number: '+85251000000' })
    .select('id, name').single()
  if (made.error) throw new Error(`restaurant create: ${made.error.message}`)
  return made.data as { id: string; name: string }
}

async function findOrCreateMember(db: Db, restaurantId: string, phone: string): Promise<string> {
  const found = await db.from('members').select('id').eq('restaurant_id', restaurantId).eq('phone', phone).maybeSingle()
  if (found.error) throw new Error(`member lookup: ${found.error.message}`)
  if (found.data) return found.data.id as string
  const made = await db.from('members')
    .insert({ restaurant_id: restaurantId, phone, name: 'Eats365 Test Diner', points_balance: 0, status: 'active' })
    .select('id').single()
  if (made.error) throw new Error(`member create: ${made.error.message}`)
  return made.data.id as string
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
