/**
 * EATS-003: Eats365 till terms on rewards through the real route, supabase-js and
 * PostgREST on a LOCAL Supabase. Only the tenant guard is faked.
 * AC-4 (threat R2): invalid terms -> 400, nothing written; the DB CHECK refuses code + offer.
 * AC-5 (threat R1): a PUT is scoped by the caller's restaurant; another restaurant's id -> 404.
 * r2 (review S2, minor 3): discount code caps -> 400; a non-UUID id -> 404.
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/app/api/dashboard/rewards/__tests__/pos-terms.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. Fake data only; cleanup deletes only
 * the two restaurants this run created (and their rewards).
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { localSupabaseUrl } from '../../../../../../scripts/eats365-crm-setup-guard'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { GET, POST, PUT } from '../route'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const ridA = randomUUID()
const ridB = randomUUID()
const rewardB = randomUUID()
const FREE_ICE = [{ offer_type: 5, product_code_list: ['ICE01'] }]
const B_TERMS = [{ offer_type: 4, discount_amount: 10, product_code_list: ['B1'] }]

const req = (method: string, body: unknown) =>
  new NextRequest('http://localhost/api/dashboard/rewards', { method, body: JSON.stringify(body) })
const base = { name: 'Free iced drink', pointsCost: 50, discountType: 'fixed_amount', discountValue: 1 }
const terms = (over: Record<string, unknown> = {}) => ({ posDiscountCode: null, offers: null, conditions: null, ...over })
const rowOf = (id: string) => psql(`SELECT row_to_json(r)::text FROM (SELECT name, discount_value, pos_discount_code, pos_offer_list, pos_condition_list FROM rewards WHERE id = '${id}') r`)
const countA = () => Number(psql(`SELECT count(*) FROM rewards WHERE restaurant_id = '${ridA}'`))

const INVALID: Array<[string, unknown]> = [
  ['code + item offer', terms({ posDiscountCode: 'VIP', offers: FREE_ICE })],
  ['item offer without product codes', terms({ offers: [{ offer_type: 5, product_code_list: [] }] })],
  ['% of 0', terms({ offers: [{ offer_type: 3, discount_percentage: 0, product_code_list: ['A'] }] })],
  ['% over 100', terms({ offers: [{ offer_type: 3, discount_percentage: 101, product_code_list: ['A'] }] })],
  ['amount 0', terms({ offers: [{ offer_type: 4, discount_amount: 0, product_code_list: ['A'] }] })],
  ['condition quantity 0', terms({ offers: FREE_ICE, conditions: [{ condition_type: 1, quantity: 0, product_code_list: ['A'] }] })],
  ['unknown extra field', terms({ offers: [{ ...FREE_ICE[0], note: 'x' }] })],
  ['discount code blank after trim', terms({ posDiscountCode: '   ' })],
  ['discount code of 65 characters', terms({ posDiscountCode: 'A'.repeat(65) })],
  ['discount code with a control character', terms({ posDiscountCode: 'VIP\u000710' })],
]

d('EATS-003: reward till terms through a real PostgREST', { timeout: 30_000 }, () => {
  beforeAll(() => {
    for (const [rid, n] of [[ridA, 'A'], [ridB, 'B']]) {
      psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'EATS-003 ${n}', 'eats003-${n.toLowerCase()}-${rid}', '+85290000000')`)
    }
    psql(`INSERT INTO rewards (id, restaurant_id, name, points_cost, discount_type, discount_value, pos_offer_list)
          VALUES ('${rewardB}', '${ridB}', 'B reward', 10, 'percentage', 5, '${JSON.stringify(B_TERMS)}')`)
  })

  beforeEach(() => {
    vi.mocked(getTenantContext).mockResolvedValue({ userId: randomUUID(), restaurantId: ridA, role: 'admin', tenantStatus: 'active' } as never)
  })

  afterAll(() => {
    psql(`DELETE FROM rewards WHERE restaurant_id IN ('${ridA}', '${ridB}'); DELETE FROM restaurants WHERE id IN ('${ridA}', '${ridB}')`)
  })

  it('AC-1: POST stores the terms; GET returns them', async () => {
    const conditions = [{ condition_type: 2, total_price: 80 }]
    const res = await POST(req('POST', { ...base, posTerms: terms({ offers: FREE_ICE, conditions }) }))

    expect(res.status).toBe(201)
    const created = await res.json()
    expect(JSON.parse(rowOf(created.id))).toMatchObject({ pos_discount_code: null, pos_offer_list: FREE_ICE, pos_condition_list: conditions })
    const list = await (await GET()).json()
    expect(list.rewards.find((r: { id: string }) => r.id === created.id).posTerms).toEqual({ posDiscountCode: null, offers: FREE_ICE, conditions })
  })

  it.each(INVALID)('AC-4: POST with %s -> 400, nothing written', async (_label, posTerms) => {
    const before = countA()
    const res = await POST(req('POST', { ...base, posTerms }))

    expect(res.status).toBe(400)
    expect(countA()).toBe(before)
  })

  it.each(INVALID)('AC-4: PUT with %s -> 400, row unchanged', async (_label, posTerms) => {
    const own = (await (await POST(req('POST', { ...base, posTerms: terms({ posDiscountCode: 'VIP10' }) }))).json()).id
    const before = rowOf(own)

    const res = await PUT(req('PUT', { id: own, name: 'changed', posTerms }))

    expect(res.status).toBe(400)
    expect(rowOf(own)).toBe(before)
  })

  it('AC-4: the DB CHECK refuses a discount code with an offer list on a reward', () => {
    expect(() => psql(`INSERT INTO rewards (restaurant_id, name, points_cost, discount_type, discount_value, pos_discount_code, pos_offer_list)
                       VALUES ('${ridA}', 'both', 10, 'percentage', 5, 'VIP', '${JSON.stringify(FREE_ICE)}')`)).toThrow(/rewards_pos_offer_list_or_discount_code/)
  })

  it("AC-5: PUT of another restaurant's reward -> 404, its row unchanged", async () => {
    const before = rowOf(rewardB)

    const res = await PUT(req('PUT', { id: rewardB, name: 'hijacked', posTerms: terms({ offers: FREE_ICE }) }))

    expect(res.status).toBe(404)
    expect(rowOf(rewardB)).toBe(before)
  })

  it('AC-5: PUT of an own reward -> 200 and the terms change; a status toggle keeps them', async () => {
    const own = (await (await POST(req('POST', base))).json()).id

    const res = await PUT(req('PUT', { id: own, posTerms: terms({ posDiscountCode: ' VIP10 ' }) }))
    expect(res.status).toBe(200)
    expect((await res.json()).posTerms).toEqual({ posDiscountCode: 'VIP10', offers: null, conditions: null })

    expect((await PUT(req('PUT', { id: own, isActive: false }))).status).toBe(200)
    expect(JSON.parse(rowOf(own))).toMatchObject({ pos_discount_code: 'VIP10', pos_offer_list: null })

    expect((await PUT(req('PUT', { id: own, posTerms: null }))).status).toBe(200)
    expect(JSON.parse(rowOf(own))).toMatchObject({ pos_discount_code: null, pos_offer_list: null, pos_condition_list: null })
  })

  it('S2: a 64-character discount code is accepted on POST', async () => {
    const res = await POST(req('POST', { ...base, posTerms: terms({ posDiscountCode: 'C'.repeat(64) }) }))

    expect(res.status).toBe(201)
    expect(JSON.parse(rowOf((await res.json()).id))).toMatchObject({ pos_discount_code: 'C'.repeat(64) })
  })

  it('minor 3: PUT with a non-UUID id -> 404', async () => {
    const res = await PUT(req('PUT', { id: 'not-a-uuid', name: 'x' }))

    expect(res.status).toBe(404)
  })
})
