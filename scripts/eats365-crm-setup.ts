// EATS-001 P1 (spec AC-11, threat R1 R2 R12): set up an Eats365 Third-Party CRM
// integration on a LOCAL Supabase for the Eats365 developer-portal test center.
//
//   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<local> \
//     npx tsx scripts/eats365-crm-setup.ts --restaurant <slug> --phone <fake +852 number> [--create]
//
// --phone is the fake test member's number (no default, so no plausible real number lives
// in this public repo); it is only stored locally and never messaged (R4).
// Prints the SID and the Key ONCE (only the Key's SHA-256 is stored; copy it into
// the test center now, it cannot be shown again). Seeds a fake test member with
// coupons I 10%, II 15%, III $20, IV $25 and IX (POS discount code `ref_id`).
// Refuses (exit 2, writes nothing) unless every Supabase URL in env is local.
// Re-running creates a NEW integration (new SID + Key) and reuses member + coupons.
import './load-env'
import { parseArgs } from 'node:util'
import { localSupabaseUrl } from './eats365-crm-setup-guard'

const ROWS = [
  { label: 'I', title: 'EATS365 I 10% off', discountType: 'percentage', discountValue: 10, days: 30 },
  { label: 'II', title: 'EATS365 II 15% off', discountType: 'percentage', discountValue: 15, days: null },
  { label: 'III', title: 'EATS365 III $20 off', discountType: 'fixed_amount', discountValue: 20, days: 30 },
  { label: 'IV', title: 'EATS365 IV $25 off', discountType: 'fixed_amount', discountValue: 25, days: null },
  { label: 'IX', title: 'EATS365 IX store discount', discountType: null, discountValue: null, days: 30, posDiscountCode: 'ref_id' },
] as const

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
      phone: { type: 'string' },
    },
  })
  if (!values.restaurant || !values.phone) {
    console.error('Usage: eats365-crm-setup.ts --restaurant <slug> --phone <fake +852 number> [--create]')
    process.exit(1)
  }
  return { slug: values.restaurant, create: values.create === true, phone: values.phone }
}

async function main(): Promise<void> {
  refuseUnlessLocal()
  const opts = options()
  const { createServerSupabaseClient } = await import('@/infrastructure/supabase/client')
  const { createEats365Integration } = await import('@/application/eats365-crm/create-integration')
  const db = createServerSupabaseClient()

  const restaurant = await findOrCreateRestaurant(db, opts.slug, opts.create)
  const memberId = await findOrCreateMember(db, restaurant.id, opts.phone)
  const coupons = await seedCoupons(db, restaurant.id, memberId)
  const { sid, key } = await createEats365Integration(restaurant.id, 'Eats365 POS (P1 test)')

  console.log(`Restaurant: ${restaurant.name} (${restaurant.id})`)
  console.log(`Test member: ${memberId} phone ${opts.phone}`)
  for (const c of coupons) console.log(`Coupon ${c.label}: ${c.id}`)
  console.log(`SID: ${sid}`)
  console.log(`Key (shown once, store it in the test center now): ${key}`)
}

type Db = ReturnType<typeof import('@/infrastructure/supabase/client').createServerSupabaseClient>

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

async function seedCoupons(db: Db, restaurantId: string, memberId: string) {
  const out: Array<{ label: string; id: string }> = []
  for (const row of ROWS) {
    const existing = await db.from('coupons').select('id')
      .eq('restaurant_id', restaurantId).eq('member_id', memberId).eq('title', row.title).limit(1).maybeSingle()
    if (existing.error) throw new Error(`coupon lookup: ${existing.error.message}`)
    const id = (existing.data?.id as string | undefined) ?? (await insertCoupon(db, restaurantId, memberId, row))
    out.push({ label: row.label, id })
  }
  return out
}

async function insertCoupon(db: Db, restaurantId: string, memberId: string, row: (typeof ROWS)[number]): Promise<string> {
  const { generateCouponCode } = await import('@/domain/value-objects/coupon-code')
  const made = await db.from('coupons').insert({
    restaurant_id: restaurantId, member_id: memberId, type: 'promo', code: generateCouponCode(), status: 'active',
    is_active: true, is_chargeable: false, title: row.title, discount_type: row.discountType, discount_value: row.discountValue,
    expires_at: row.days ? new Date(Date.now() + row.days * 86_400_000).toISOString() : null,
    pos_discount_code: 'posDiscountCode' in row ? row.posDiscountCode : null,
  }).select('id').single()
  if (made.error) throw new Error(`coupon create: ${made.error.message}`)
  return made.data.id as string
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
