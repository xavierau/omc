/**
 * EATS-001 P1 r6: /member/query's use case unmocked through supabase-js, a real
 * PostgREST and eats365_member_coupons on a LOCAL Supabase. The route tests use
 * a recording fake that accepts any column, which is how bug A (members has no
 * created_at, so every found-member query failed with 42703) shipped green.
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/application/eats365-crm/__tests__/query-member.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. Fake data only; cleanup
 * deletes only the restaurant this run created.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { localSupabaseUrl } from '../../../../scripts/eats365-crm-setup-guard'
import { queryEats365Member } from '../query-member'
import type { PosIntegration } from '@/domain/entities/pos-integration'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

// The Eats365 test center's member phone: possible but not valid in libphonenumber's metadata (bug B).
const TEST_CENTER_PHONE = '+85290000000'
const rid = randomUUID()
const mid = randomUUID()
const cid = randomUUID()
const integration = { id: randomUUID(), restaurantId: rid } as PosIntegration

d('EATS-001 r6: queryEats365Member through a real PostgREST', { timeout: 30_000 }, () => {
  beforeAll(() => {
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'EATS-001 r6', 'eats001-r6-${rid}', '+85230000000')`)
    psql(`INSERT INTO members (id, restaurant_id, phone, name, points_balance, status) VALUES ('${mid}', '${rid}', '${TEST_CENTER_PHONE}', 'Diner', 30, 'active')`)
    psql(`INSERT INTO coupons (id, restaurant_id, member_id, type, code, status, is_active, discount_type, discount_value)
          VALUES ('${cid}', '${rid}', '${mid}', 'promo', 'R6${cid.slice(0, 4).toUpperCase()}', 'active', true, 'percentage', 10)`)
  })

  afterAll(() => {
    psql(`DELETE FROM coupons WHERE restaurant_id = '${rid}'; DELETE FROM members WHERE restaurant_id = '${rid}';
          DELETE FROM restaurants WHERE id = '${rid}'`)
  })

  it('bug A: member_id of an active member -> 0 with member, coupon_list and member_plan', async () => {
    const out = await queryEats365Member({ identifier_type: 'member_id', identifier: mid }, integration)
    expect(out.message_code).toBe(0)
    if (out.message_code !== 0) return
    expect(out.member).toMatchObject({ member_id: mid, phone_number: TEST_CENTER_PHONE, point_balance: 30 })
    expect(out.member.coupon_list.map((c) => c.coupon_id)).toEqual([cid])
    expect(out.member.member_plan.code).toBe('standard')
  })

  it.each([TEST_CENTER_PHONE, '+852 90000000', '85290000000'])('bug B: phone %s finds the member', async (identifier) => {
    const out = await queryEats365Member({ identifier_type: 'phone_number', identifier }, integration)
    expect(out.message_code).toBe(0)
    if (out.message_code === 0) expect(out.member.member_id).toBe(mid)
  })

  it('r10: stored offer_list and condition_list come back through PostgREST as stored', async () => {
    const sid = randomUUID()
    const offers = [{ offer_type: 5, product_code_list: ['000001'] }]
    const conditions = [{ condition_type: 1, quantity: 2, product_code_list: ['000001'] }]
    psql(`INSERT INTO coupons (id, restaurant_id, member_id, type, code, status, is_active, pos_offer_list, pos_condition_list)
          VALUES ('${sid}', '${rid}', '${mid}', 'promo', 'R10${sid.slice(0, 3).toUpperCase()}', 'active', true,
                  '${JSON.stringify(offers)}', '${JSON.stringify(conditions)}')`)
    const out = await queryEats365Member({ identifier_type: 'member_id', identifier: mid }, integration)
    expect(out.message_code).toBe(0)
    if (out.message_code !== 0) return
    const stored = out.member.coupon_list.find((c) => c.coupon_id === sid)
    expect(stored).toMatchObject({ offer_list: offers, condition_list: conditions })
    expect(out.member.coupon_list.find((c) => c.coupon_id === cid)).toMatchObject({ offer_list: [{ offer_type: 1, discount_percentage: 10 }], condition_list: [] })
  })
})
