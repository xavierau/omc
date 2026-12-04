/**
 * EATS-003: Eats365 till terms on coupons through the real routes, supabase-js and
 * PostgREST on a LOCAL Supabase. Only the tenant guard is faked.
 * AC-3: create and edit set the terms; /member/query returns them.
 * AC-4 (threat R2): invalid terms -> 400, nothing written.
 * AC-5 (threat R1): a PATCH is scoped by the caller's restaurant; another restaurant's id -> 404.
 * r2 (review S1): an edit saved from the form keeps expires_at unless the date was changed.
 * r2 (review S2, minor 3): discount code caps -> 400; a non-UUID id -> 404.
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/app/api/dashboard/coupons/__tests__/pos-terms.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. Fake data only; cleanup deletes only
 * the two restaurants this run created (and their members and coupons).
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { localSupabaseUrl } from '../../../../../../scripts/eats365-crm-setup-guard'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { GET, POST } from '../route'
import { PATCH } from '../[id]/route'
import { queryEats365Member } from '@/application/eats365-crm/query-member'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import type { CouponListItem } from '@/hooks/use-coupons'
import { couponFormOf, couponRequestBody } from '@/components/dashboard/coupon-form-model'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

const ridA = randomUUID()
const ridB = randomUUID()
const memberA = randomUUID()
const couponB = randomUUID()
const FREE_ICE = [{ offer_type: 5, product_code_list: ['ICE01'] }]
const B_TERMS = [{ offer_type: 4, discount_amount: 10, product_code_list: ['B1'] }]

const code = () => `E3${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`
const post = (body: unknown) => POST(new NextRequest('http://localhost/api/dashboard/coupons', { method: 'POST', body: JSON.stringify(body) }))
const patch = (id: string, body: unknown) =>
  PATCH(new NextRequest(`http://localhost/api/dashboard/coupons/${id}`, { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })
const terms = (over: Record<string, unknown> = {}) => ({ posDiscountCode: null, offers: null, conditions: null, ...over })
const rowOf = (id: string) => psql(`SELECT row_to_json(c)::text FROM (SELECT description, is_active, pos_discount_code, pos_offer_list, pos_condition_list FROM coupons WHERE id = '${id}') c`)
const expiryOf = (id: string) => psql(`SELECT expires_at::text FROM coupons WHERE id = '${id}'`)
const listed = async (id: string): Promise<CouponListItem> => {
  const res = await GET(new NextRequest('http://localhost/api/dashboard/coupons?page=1'))
  return (await res.json()).coupons.find((c: CouponListItem) => c.id === id)
}
const ownCouponExpiring = (expiresAt: string) => {
  const id = randomUUID()
  psql(`INSERT INTO coupons (id, restaurant_id, member_id, type, code, status, is_active, description, discount_type, discount_value, expires_at)
        VALUES ('${id}', '${ridA}', '${memberA}', 'reward', '${code()}', 'active', true, '$1 off', 'fixed_amount', 1, '${expiresAt}')`)
  return id
}
const countA = () => Number(psql(`SELECT count(*) FROM coupons WHERE restaurant_id = '${ridA}'`))
const tillCoupon = async (id: string) => {
  const out = await queryEats365Member({ identifier_type: 'member_id', identifier: memberA }, { id: randomUUID(), restaurantId: ridA } as PosIntegration)
  if (out.message_code !== 0) throw new Error(`member/query ${out.message_code}`)
  return out.member.coupon_list.find((c) => c.coupon_id === id)
}

const INVALID: Array<[string, unknown]> = [
  ['code + item offer', terms({ posDiscountCode: 'VIP', offers: FREE_ICE })],
  ['item offer without product codes', terms({ offers: [{ offer_type: 4, discount_amount: 5, product_code_list: [] }] })],
  ['% over 100', terms({ offers: [{ offer_type: 3, discount_percentage: 101, product_code_list: ['A'] }] })],
  ['amount below 0', terms({ offers: [{ offer_type: 4, discount_amount: -1, product_code_list: ['A'] }] })],
  ['condition quantity 0', terms({ offers: FREE_ICE, conditions: [{ condition_type: 1, quantity: 0, product_code_list: ['A'] }] })],
  ['unknown extra field', { ...terms({ offers: FREE_ICE }), extra: 1 }],
  ['discount code blank after trim', terms({ posDiscountCode: '   ' })],
  ['discount code of 65 characters', terms({ posDiscountCode: 'A'.repeat(65) })],
  ['discount code with a control character', terms({ posDiscountCode: 'VIP\u000710' })],
]

d('EATS-003: coupon till terms through a real PostgREST', { timeout: 30_000 }, () => {
  beforeAll(() => {
    for (const [rid, n] of [[ridA, 'A'], [ridB, 'B']]) {
      psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'EATS-003 ${n}', 'eats003c-${n.toLowerCase()}-${rid}', '+85290000000')`)
    }
    psql(`INSERT INTO members (id, restaurant_id, phone, name, points_balance, status) VALUES ('${memberA}', '${ridA}', '+85291234567', 'Diner', 0, 'active')`)
    psql(`INSERT INTO coupons (id, restaurant_id, type, code, status, is_active, description, pos_offer_list)
          VALUES ('${couponB}', '${ridB}', 'shared', '${code()}', 'active', true, 'B coupon', '${JSON.stringify(B_TERMS)}')`)
  })

  beforeEach(() => {
    vi.mocked(getTenantContext).mockResolvedValue({ userId: randomUUID(), restaurantId: ridA, role: 'admin', tenantStatus: 'active' } as never)
  })

  afterAll(() => {
    psql(`DELETE FROM coupons WHERE restaurant_id IN ('${ridA}', '${ridB}'); DELETE FROM members WHERE restaurant_id = '${ridA}';
          DELETE FROM restaurants WHERE id IN ('${ridA}', '${ridB}')`)
  })

  it('AC-3: create sets the terms; /member/query returns them for the member', async () => {
    const conditions = [{ condition_type: 1, quantity: 2, product_code_list: ['BUN1'] }]
    const res = await post({ type: 'promo', code: code(), memberId: memberA, posTerms: terms({ offers: FREE_ICE, conditions }) })

    expect(res.status).toBe(201)
    const created = await res.json()
    expect(created.posTerms).toEqual({ posDiscountCode: null, offers: FREE_ICE, conditions })
    expect(await tillCoupon(created.id)).toMatchObject({ offer_list: FREE_ICE, condition_list: conditions })
  })

  it('AC-3: edit sets a discount code; /member/query returns discount_code', async () => {
    const created = await (await post({ type: 'promo', code: code(), memberId: memberA, discountType: 'percentage', discountValue: 10 })).json()

    const res = await patch(created.id, { posTerms: terms({ posDiscountCode: 'VIP10' }) })

    expect(res.status).toBe(200)
    expect(await tillCoupon(created.id)).toMatchObject({ discount_code: 'VIP10', is_referring_store_defined_discount: true, offer_list: [] })
  })

  it.each(INVALID)('AC-4: POST with %s -> 400, nothing written', async (_label, posTerms) => {
    const before = countA()
    const res = await post({ type: 'shared', code: code(), posTerms })

    expect(res.status).toBe(400)
    expect(countA()).toBe(before)
  })

  it.each(INVALID)('AC-4: PATCH with %s -> 400, row unchanged', async (_label, posTerms) => {
    const own = (await (await post({ type: 'shared', code: code(), posTerms: terms({ offers: FREE_ICE }) })).json()).id
    const before = rowOf(own)

    const res = await patch(own, { description: 'changed', posTerms })

    expect(res.status).toBe(400)
    expect(rowOf(own)).toBe(before)
  })

  it("AC-5: PATCH of another restaurant's coupon -> 404, its row unchanged", async () => {
    const before = rowOf(couponB)

    const res = await patch(couponB, { description: 'hijacked', isActive: false, posTerms: terms({ offers: FREE_ICE }) })

    expect(res.status).toBe(404)
    expect(rowOf(couponB)).toBe(before)
  })

  it('AC-5: PATCH of an own coupon -> 200; a PATCH without posTerms keeps them', async () => {
    const own = (await (await post({ type: 'shared', code: code(), posTerms: terms({ offers: FREE_ICE }) })).json()).id

    const res = await patch(own, { description: 'renamed' })

    expect(res.status).toBe(200)
    expect(JSON.parse(rowOf(own))).toMatchObject({ description: 'renamed', pos_offer_list: FREE_ICE })
  })

  it('S1: an edit saved from the form without a date change keeps expires_at byte-identical', async () => {
    const id = ownCouponExpiring('2026-12-31T15:59:59Z')
    const before = expiryOf(id)
    const loaded = await listed(id)

    const res = await patch(id, { ...couponRequestBody(couponFormOf(loaded), loaded), posTerms: terms({ offers: FREE_ICE }) })

    expect(res.status).toBe(200)
    expect(expiryOf(id)).toBe(before)
    expect(psql(`SELECT expires_at = '2026-12-31T15:59:59Z'::timestamptz FROM coupons WHERE id = '${id}'`)).toBe('t')
    expect(JSON.parse(rowOf(id))).toMatchObject({ pos_offer_list: FREE_ICE })
  })

  it('S1: an edit saved from the form with a changed date updates expires_at', async () => {
    const id = ownCouponExpiring('2026-12-31T15:59:59Z')
    const loaded = await listed(id)

    const res = await patch(id, couponRequestBody({ ...couponFormOf(loaded), expiresAt: '2027-01-15' }, loaded))

    expect(res.status).toBe(200)
    expect(psql(`SELECT expires_at = '2027-01-15T00:00:00Z'::timestamptz FROM coupons WHERE id = '${id}'`)).toBe('t')
  })

  it('minor 3: PATCH with a non-UUID id -> 404', async () => {
    const res = await patch('not-a-uuid', { description: 'x' })

    expect(res.status).toBe(404)
  })
})
