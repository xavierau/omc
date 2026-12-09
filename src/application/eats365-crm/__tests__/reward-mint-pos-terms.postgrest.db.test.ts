/**
 * EATS-003 AC-2 (threat R3): a reward's till terms reach the till. The reward is saved through
 * the real dashboard route, redeemed with points (redeemRewardUseCase) or minted by a stamp card
 * (mintAndDeliverReward, source stamp_campaign), and the real /member/query route, called with
 * this run's own Eats365 Sid and Key, returns the coupon with the reward's terms.
 * supabase-js + PostgREST on a LOCAL Supabase; the tenant guard, WhatsApp sends and the QR
 * upload are faked. The Key stays in memory and is never printed.
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/application/eats365-crm/__tests__/reward-mint-pos-terms.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. Fake data only; cleanup deletes only the
 * restaurant this run created and its rows.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { NextRequest } from 'next/server'
import { localSupabaseUrl } from '../../../../scripts/eats365-crm-setup-guard'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/infrastructure/whatsapp/messaging', () => ({
  sendTextMessage: vi.fn(async () => ({ ok: true })),
  sendImageMessage: vi.fn(async () => ({ ok: true })),
}))
vi.mock('@/infrastructure/supabase/storage', () => ({ uploadCouponQr: vi.fn(async () => 'https://qr.invalid/x.png') }))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { POST as createRewardRoute } from '@/app/api/dashboard/rewards/route'
import { POST as memberQuery } from '@/app/api/integrations/eats365/member/query/route'
import { connectEats365 } from '../connection'
import { redeemRewardUseCase } from '@/application/redeem-reward'
import { mintAndDeliverReward } from '@/application/mint-and-deliver-reward'
import { getRewardById } from '@/infrastructure/supabase/repositories/reward-repository'
import { Language } from '@/domain/value-objects/language'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

const rid = randomUUID()
const mid = randomUUID()
const FREE_ICE = [{ offer_type: 5, product_code_list: ['ICE01', 'ICE02'] }]
const MIN_SPEND = [{ condition_type: 2, total_price: 80 }]
let sid = ''
let key = ''

async function saveReward(name: string, posTerms: unknown): Promise<string> {
  const res = await createRewardRoute(new NextRequest('http://localhost/api/dashboard/rewards', {
    method: 'POST', body: JSON.stringify({ name, pointsCost: 10, discountType: 'fixed_amount', discountValue: 1, posTerms }),
  }))
  expect(res.status).toBe(201)
  return (await res.json()).id
}

async function tillCouponFor(code: string) {
  const couponId = psql(`SELECT id FROM coupons WHERE restaurant_id = '${rid}' AND code = '${code}'`)
  const res = await memberQuery(new NextRequest('http://localhost/api/integrations/eats365/member/query', {
    method: 'POST', headers: { sid, authorization: key, 'content-type': 'application/json' },
    body: JSON.stringify({ identifier_type: 'member_id', identifier: mid }),
  }))
  expect(res.status).toBe(200)
  const body = await res.json()
  expect(body.message_code).toBe(0)
  return body.member.coupon_list.find((c: { coupon_id: string }) => c.coupon_id === couponId)
}

d('EATS-003 AC-2: minted reward coupons carry the reward\'s till terms to /member/query', { timeout: 30_000 }, () => {
  beforeAll(async () => {
    psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'EATS-003 mint', 'eats003-mint-${rid}', '+85290000000')`)
    psql(`INSERT INTO members (id, restaurant_id, phone, name, points_balance, status) VALUES ('${mid}', '${rid}', '+85291234567', 'Diner', 100, 'active')`)
    vi.mocked(getTenantContext).mockResolvedValue({ userId: randomUUID(), restaurantId: rid, role: 'admin', tenantStatus: 'active' } as never)
    ;({ sid, key } = await connectEats365({ restaurantId: rid, name: 'EATS-003 test', actorUserId: randomUUID() }))
  })

  afterAll(() => {
    psql(`DELETE FROM coupon_redemptions WHERE restaurant_id = '${rid}'; DELETE FROM events WHERE restaurant_id = '${rid}';
          DELETE FROM coupons WHERE restaurant_id = '${rid}'; DELETE FROM rewards WHERE restaurant_id = '${rid}';
          DELETE FROM members WHERE restaurant_id = '${rid}'; DELETE FROM integration_settings_audit WHERE restaurant_id = '${rid}';
          DELETE FROM pos_integrations WHERE restaurant_id = '${rid}'; DELETE FROM restaurants WHERE id = '${rid}'`)
  })

  it('points: a free-item reward with a minimum spend -> offer_list type 5 and the condition', async () => {
    const rewardId = await saveReward('Free iced drink', { posDiscountCode: null, offers: FREE_ICE, conditions: MIN_SPEND })

    const out = await redeemRewardUseCase({ memberId: mid, rewardId, restaurantId: rid, phone: '+85291234567', phoneNumberId: 'pn', language: Language.EN })

    expect(out.success).toBe(true)
    if (!out.success) return
    expect(await tillCouponFor(out.couponCode)).toMatchObject({
      offer_list: FREE_ICE, condition_list: MIN_SPEND, is_referring_store_defined_discount: false,
    })
  })

  it('points: a discount-code reward -> discount_code and is_referring_store_defined_discount', async () => {
    const rewardId = await saveReward('Store VIP', { posDiscountCode: 'VIP10', offers: null, conditions: null })

    const out = await redeemRewardUseCase({ memberId: mid, rewardId, restaurantId: rid, phone: '+85291234567', phoneNumberId: 'pn', language: Language.EN })

    expect(out.success).toBe(true)
    if (!out.success) return
    expect(await tillCouponFor(out.couponCode)).toMatchObject({ discount_code: 'VIP10', is_referring_store_defined_discount: true, offer_list: [] })
  })

  it('stamp card: the minted coupon carries the reward\'s terms', async () => {
    const rewardId = await saveReward('Stamp free drink', { posDiscountCode: null, offers: FREE_ICE, conditions: null })
    const reward = await getRewardById(rewardId)

    const code = await mintAndDeliverReward({
      reward: reward!, restaurantId: rid, memberId: mid, phone: '+85291234567', phoneNumberId: 'pn', language: Language.EN, source: 'stamp_campaign',
    })

    expect(await tillCouponFor(code)).toMatchObject({ offer_list: FREE_ICE, condition_list: [] })
  })
})
