/**
 * EATS-005 AC-1, AC-2, AC-3 (reconcile bounds), AC-4, AC-5 (spec specs/2026-12-07-stamp-reward-retry,
 * threat R1, R2, R4, R5, R6): a completed card always ends with exactly one reward coupon.
 * Unmocked down to supabase-js + PostgREST + migration 108 on a LOCAL Supabase; WhatsApp sends and
 * the QR upload are faked, the coupon repository is the real one wrapped so a test can fail one mint.
 * The reconcile runs with its real listing query, filtered to this run's restaurants.
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/application/__tests__/stamp-reward-retry.postgrest.db.test.ts
 *
 * Fake data only; cleanup deletes only the restaurants this run created and their rows.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest'
import { NextRequest } from 'next/server'
import { localSupabaseUrl } from '../../../scripts/eats365-crm-setup-guard'

vi.mock('@/infrastructure/whatsapp/messaging', () => ({
  sendTextMessage: vi.fn(async () => ({ ok: true })),
  sendImageMessage: vi.fn(async () => ({ ok: true })),
  sendInteractiveButtons: vi.fn(async () => ({ ok: true })),
  sendInteractiveList: vi.fn(async () => ({ ok: true })),
  sendCtaUrlButton: vi.fn(async () => ({ ok: true })),
  sendInteractiveFlow: vi.fn(async () => ({ ok: true })),
}))
vi.mock('@/infrastructure/supabase/storage', () => ({ uploadCouponQr: vi.fn(async () => 'https://qr.invalid/x.png') }))
vi.mock('@/infrastructure/supabase/repositories/coupon-repository', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/infrastructure/supabase/repositories/coupon-repository')>()
  return { ...real, createCoupon: vi.fn(real.createCoupon) }
})
vi.mock('@/infrastructure/supabase/repositories/event-repository', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/infrastructure/supabase/repositories/event-repository')>()
  return { ...real, createEvent: vi.fn(real.createEvent) }
})
// r2 (review C1): one-shot fault on the next `rewards` read, as PostgREST reports a statement timeout.
const fault = vi.hoisted(() => ({ rewardRead: false }))
vi.mock('@/infrastructure/supabase/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/infrastructure/supabase/client')>()
  const timeout = () => {
    const chain: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'single', 'maybeSingle']) chain[m] = () => chain
    chain.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(
      { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }).then(ok, ko)
    return chain
  }
  return {
    ...real,
    createServerSupabaseClient: () => {
      const client = real.createServerSupabaseClient()
      return new Proxy(client, {
        get: (target, prop, receiver) => prop !== 'from' ? Reflect.get(target, prop, receiver) : (table: string) => {
          if (table !== 'rewards' || !fault.rewardRead) return target.from(table)
          fault.rewardRead = false
          return timeout()
        },
      })
    },
  }
})

import * as messaging from '@/infrastructure/whatsapp/messaging'
import { createCoupon } from '@/infrastructure/supabase/repositories/coupon-repository'
import { createEvent } from '@/infrastructure/supabase/repositories/event-repository'
import { listPendingStampRewardCards } from '@/infrastructure/supabase/repositories/stamp-card-repository'
import { POST as closeRoute } from '@/app/api/integrations/eats365/transaction/close/route'
import { POST as memberQuery } from '@/app/api/integrations/eats365/member/query/route'
import { applyStampUseCase } from '@/application/apply-stamp-use-case'
import { issueStampCardReward } from '@/application/issue-stamp-card-reward'
import { reconcileStampRewards } from '@/application/reconcile-stamp-rewards'
import { connectEats365 } from '@/application/eats365-crm/connection'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

interface Till { rid: string; sid: string; key: string; campaignId: string; rewardId: string }
const created: string[] = []

/** A fake restaurant, its Eats365 connection and an active 2-stamp campaign (cap 2) with till terms. */
async function till(): Promise<Till> {
  const rid = randomUUID(), rewardId = randomUUID(), campaignId = randomUUID()
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'EATS-005', 'eats005-${rid}', '+85290000000')`)
  created.push(rid)
  const { sid, key } = await connectEats365({ restaurantId: rid, name: 'EATS-005 test', actorUserId: randomUUID() })
  psql(`INSERT INTO rewards (id, restaurant_id, name, points_cost, discount_type, discount_value, coupon_expiry_days,
                             pos_discount_code, pos_condition_list)
        VALUES ('${rewardId}', '${rid}', 'Free coffee', 0, 'fixed_amount', 30, 14, 'COF30', '[{"condition_type":2,"total_price":50}]')`)
  psql(`INSERT INTO stamp_campaigns (id, restaurant_id, name, stamps_required, reward_id, status, max_stamps_per_day)
        VALUES ('${campaignId}', '${rid}', 'Coffee card', 2, '${rewardId}', 'active', 2)`)
  return { rid, sid, key, campaignId, rewardId }
}

function member(t: Till): string {
  const mid = randomUUID()
  psql(`INSERT INTO members (id, restaurant_id, phone, name, points_balance, status)
        VALUES ('${mid}', '${t.rid}', '+8529${mid.slice(0, 7).replace(/\D/g, '1')}', 'Diner', 0, 'active')`)
  return mid
}

/** A completed card for the member, completed `minutesAgo`, not yet issued. */
function completedCard(t: Till, mid: string, opts: { minutesAgo?: number; rewardId?: string } = {}): string {
  const id = randomUUID()
  psql(`INSERT INTO member_stamp_cards (id, restaurant_id, member_id, campaign_id, stamps_count, stamps_required, reward_id, status, completed_at)
        VALUES ('${id}', '${t.rid}', '${mid}', '${t.campaignId}', 2, 2, '${opts.rewardId ?? t.rewardId}', 'completed',
                now() - interval '${opts.minutesAgo ?? 30} minutes')`)
  return id
}

const call = (route: (r: NextRequest) => Promise<Response>, t: Till, body: unknown) =>
  route(new NextRequest('http://localhost/api/integrations/eats365/x', {
    method: 'POST', headers: { sid: t.sid, authorization: t.key, 'content-type': 'application/json', 'x-real-ip': '10.9.9.9' },
    body: JSON.stringify(body),
  })).then((r) => r.json())
const close = (t: Till, mid: string, ref: string) =>
  call(closeRoute, t, { member_id: mid, order: { reference_id: ref, final_price: 120, payment_list: [] } })
const query = (t: Till, mid: string) => call(memberQuery, t, { identifier_type: 'member_id', identifier: mid })
const staffScan = (t: Till, mid: string) => applyStampUseCase({
  restaurantId: t.rid, memberId: mid, campaignId: t.campaignId, actorUserId: randomUUID(), maxPerDay: 2,
  phone: '+85291234567', phoneNumberId: 'pn', language: 'en',
})

/** Reconcile over this run's restaurants only, with the real listing query. */
const reconcile = (opts: { graceMs?: number; limit?: number } = {}) => reconcileStampRewards({
  listPending: (q) => listPendingStampRewardCards({ ...q, restaurantIds: created }),
  issue: (cardId) => issueStampCardReward(cardId, { retry: true }),
}, { graceMs: 0, ...opts })

const coupons = (mid: string) => psql(`SELECT COALESCE(string_agg(type || '|' || description || '|' || discount_type || '|' || discount_value::int || '|'
    || COALESCE(pos_discount_code, '-') || '|' || COALESCE(pos_condition_list::text, '-')
    || '|' || (expires_at > now() + interval '13 days' AND expires_at < now() + interval '15 days'), ',' ORDER BY created_at), '')
  FROM coupons WHERE member_id = '${mid}'`)
const couponCount = (mid: string) => Number(psql(`SELECT count(*) FROM coupons WHERE member_id = '${mid}'`))
const rewardEvents = (mid: string) => psql(`SELECT COALESCE(string_agg(COALESCE(data_json->>'retry', 'none') || ':' || (data_json->>'card_id'), ','), '')
  FROM events WHERE member_id = '${mid}' AND type = 'reward_redeem'`)
const completedCardOf = (mid: string) => psql(`SELECT id FROM member_stamp_cards WHERE member_id = '${mid}' AND status = 'completed'`)
const issuedState = (cardId: string) => psql(`SELECT (reward_issued_at IS NOT NULL) || ':' || COALESCE((reward_coupon_id = (SELECT id FROM coupons WHERE stamp_card_id = '${cardId}'))::text, '')
  || ':' || (reward_failed_at IS NOT NULL) FROM member_stamp_cards WHERE id = '${cardId}'`)
const sends = () => Object.values(messaging).filter((f) => vi.isMockFunction(f)) as Array<ReturnType<typeof vi.fn>>
const sendCount = () => sends().reduce((n, f) => n + f.mock.calls.length, 0)
/** An old-code reward coupon (no card link, the reward's name) for `mid`, created `minutesAfter` the card completed. */
function legacyCoupon(t: Till, mid: string, card: string, minutesAfter: number): string {
  const id = randomUUID()
  psql(`INSERT INTO coupons (id, restaurant_id, type, code, status, member_id, max_uses, is_active, description, discount_type, discount_value, created_at)
        SELECT '${id}', '${t.rid}', 'reward', 'OLD-${id.slice(0, 8)}', 'active', '${mid}', 1, true, 'Free coffee', 'fixed_amount', 30,
               completed_at + interval '${minutesAfter} minutes' FROM member_stamp_cards WHERE id = '${card}'`)
  return id
}
const cardCoupon = (cardId: string) => psql(`SELECT (reward_issued_at IS NOT NULL) || ':' || COALESCE(reward_coupon_id::text, '-')
  FROM member_stamp_cards WHERE id = '${cardId}'`)
const openCards = (mid: string) => Number(psql(`SELECT count(*) FROM member_stamp_cards WHERE member_id = '${mid}' AND status = 'in_progress'`))
const failNextMint = () => vi.mocked(createCoupon).mockRejectedValueOnce(new Error('createCoupon: canceling statement due to statement timeout'))

d('EATS-005: a completed stamp card always gets exactly one reward coupon', { timeout: 60_000 }, () => {
  let t: Till

  beforeAll(async () => { t = await till() })
  beforeEach(() => { for (const send of sends()) send.mockClear() })

  afterAll(() => {
    for (const rid of created.splice(0)) {
      psql(`DELETE FROM pos_transactions WHERE restaurant_id = '${rid}'; DELETE FROM coupon_redemptions WHERE restaurant_id = '${rid}';
            DELETE FROM events WHERE restaurant_id = '${rid}'; DELETE FROM coupons WHERE restaurant_id = '${rid}';
            DELETE FROM member_stamp_cards WHERE restaurant_id = '${rid}'; DELETE FROM stamp_campaigns WHERE restaurant_id = '${rid}';
            DELETE FROM rewards WHERE restaurant_id = '${rid}'; DELETE FROM members WHERE restaurant_id = '${rid}';
            DELETE FROM integration_settings_audit WHERE restaurant_id = '${rid}';
            DELETE FROM pos_integrations WHERE restaurant_id = '${rid}'; DELETE FROM restaurants WHERE id = '${rid}'`)
    }
  })

  it('AC-1 (R2) POS path: the mint fails -> no coupon; one reconcile -> one coupon with the reward\'s terms, card issued', async () => {
    const mid = member(t)
    await close(t, mid, `a1p-1-${mid}`)
    failNextMint()
    await close(t, mid, `a1p-2-${mid}`)
    const card = completedCardOf(mid)
    expect(couponCount(mid)).toBe(0)
    expect(issuedState(card)).toBe('false::false')

    const run = await reconcile()
    expect(run.stampRewardsIssued).toBe(1)
    expect(coupons(mid)).toBe('reward|Free coffee|fixed_amount|30|COF30|[{"total_price": 50, "condition_type": 2}]|true')
    expect(issuedState(card)).toBe('true:true:false')
    expect(rewardEvents(mid)).toBe(`true:${card}`)
    expect((await query(t, mid)).member.coupon_list).toHaveLength(1)
  })

  it('AC-1 (R2) staff path: the mint fails -> no coupon; one reconcile -> one coupon on the card\'s member, card issued', async () => {
    const mid = member(t)
    await staffScan(t, mid)
    failNextMint()
    expect((await staffScan(t, mid)).completed).toBe(true)
    const card = completedCardOf(mid)
    expect(couponCount(mid)).toBe(0)

    await reconcile()
    expect(coupons(mid)).toBe('reward|Free coffee|fixed_amount|30|COF30|[{"total_price": 50, "condition_type": 2}]|true')
    expect(psql(`SELECT restaurant_id || ':' || stamp_card_id FROM coupons WHERE member_id = '${mid}'`)).toBe(`${t.rid}:${card}`)
    expect(issuedState(card)).toBe('true:true:false')
  })

  it('AC-2 (R1, R4): immediate issue + 2 reconcile runs + 2 concurrent issues -> 1 coupon, 1 reward_redeem event', async () => {
    const mid = member(t)
    await close(t, mid, `a2-1-${mid}`)
    await close(t, mid, `a2-2-${mid}`)
    const card = completedCardOf(mid)
    expect(couponCount(mid)).toBe(1)
    await reconcile()
    await reconcile()
    const both = await Promise.all([issueStampCardReward(card, { retry: true }), issueStampCardReward(card, { retry: true })])
    expect(both.map((r) => r.status)).toEqual(['already_issued', 'already_issued'])
    expect(couponCount(mid)).toBe(1)
    expect(rewardEvents(mid)).toBe(`none:${card}`)
  })

  it('AC-2 (R1): two concurrent first issues of one card -> exactly one issued, 1 coupon, 1 event', async () => {
    const mid = member(t)
    const card = completedCard(t, mid)
    const both = await Promise.all([issueStampCardReward(card, { retry: true }), issueStampCardReward(card, { retry: true })])
    expect(both.map((r) => r.status).sort()).toEqual(['already_issued', 'issued'])
    expect(couponCount(mid)).toBe(1)
    expect(rewardEvents(mid)).toBe(`true:${card}`)
  })

  it('AC-3 (R5): grace period -> a card completed just now is left to the immediate path', async () => {
    const mid = member(t)
    const card = completedCard(t, mid, { minutesAgo: 0 })
    await reconcile({ graceMs: 10 * 60_000 })
    expect(couponCount(mid)).toBe(0)
    expect(issuedState(card)).toBe('false::false')
    await reconcile()
    expect(couponCount(mid)).toBe(1)
  })

  it('AC-3 (R5): batch limit -> one run issues at most `limit` cards, the next run the rest', async () => {
    const mids = [member(t), member(t), member(t)]
    for (const mid of mids) completedCard(t, mid, { minutesAgo: 60 })
    const first = await reconcile({ limit: 2 })
    expect(first.stampRewardsIssued).toBe(2)
    expect(mids.map(couponCount).reduce((a, b) => a + b)).toBe(2)
    await reconcile({ limit: 2 })
    expect(mids.map(couponCount)).toEqual([1, 1, 1])
  })

  it('AC-3 (R5): the card\'s reward no longer exists -> marked failed, not retried on the next run', async () => {
    const mid = member(t)
    const card = completedCard(t, mid, { rewardId: randomUUID() })
    const first = await reconcile()
    expect(first.stampRewardsFailed).toBe(1)
    expect(issuedState(card)).toBe('false::true')
    const second = await reconcile()
    expect(second.stampRewardsFailed).toBe(0)
    expect(couponCount(mid)).toBe(0)
  })

  it('AC-4: the reconcile and the POS issue send nothing; a fresh staff completion sends its WhatsApp once', async () => {
    const pos = member(t)
    await close(t, pos, `a4-1-${pos}`)
    await close(t, pos, `a4-2-${pos}`)
    expect(couponCount(pos)).toBe(1)
    completedCard(t, member(t))
    expect((await reconcile()).stampRewardsIssued).toBe(1)
    expect(sendCount()).toBe(0)

    const staff = member(t)
    await staffScan(t, staff)
    await staffScan(t, staff)
    expect(vi.mocked(messaging.sendTextMessage)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(messaging.sendImageMessage)).toHaveBeenCalledTimes(1)
    await reconcile()
    expect(sendCount()).toBe(2)
    expect(couponCount(staff)).toBe(1)
  })

  it('AC-5 (R6): a completed card marked issued with no coupon (as the backfill leaves it) -> reconcile mints nothing', async () => {
    const mid = member(t)
    const card = completedCard(t, mid, { minutesAgo: 600 })
    psql(`UPDATE member_stamp_cards SET reward_issued_at = completed_at WHERE id = '${card}'`)
    await reconcile()
    expect(await issueStampCardReward(card, { retry: true })).toEqual({ status: 'already_issued' })
    expect(couponCount(mid)).toBe(0)
  })

  it('r2 C1: a reward read error leaves the card pending (errored, not failed); the next run issues it', async () => {
    const mid = member(t)
    const card = completedCard(t, mid)
    fault.rewardRead = true
    const first = await reconcile()
    expect(first.stampRewardsErrored).toBe(1)
    expect(first.stampRewardsFailed).toBe(0)
    expect(issuedState(card)).toBe('false::false')
    expect(couponCount(mid)).toBe(0)

    expect((await reconcile()).stampRewardsIssued).toBe(1)
    expect(issuedState(card)).toBe('true:true:false')
    expect(couponCount(mid)).toBe(1)
  })

  it('r2 I1: an old-code coupon for the card inside the window -> the reconcile mints 0 and marks the card with it', async () => {
    const mid = member(t)
    const card = completedCard(t, mid)
    const old = legacyCoupon(t, mid, card, 1)
    const run = await reconcile()
    expect(run.stampRewardsIssued).toBe(0)
    expect(run.stampRewardsAlreadyIssued).toBe(1)
    expect(couponCount(mid)).toBe(1)
    expect(cardCoupon(card)).toBe(`true:${old}`)
    expect(rewardEvents(mid)).toBe('')
    expect((await reconcile()).stampRewardsIssued).toBe(0)
    expect(couponCount(mid)).toBe(1)
  })

  it.each([
    ['created after the window', 11, false],
    ['created before the card completed', -1, false],
    ['of another member', 1, true],
  ])('r2 I1: an unlinked reward coupon %s is not adopted; the reconcile mints the card its own', async (_why, minutesAfter, otherMember) => {
    const mid = member(t)
    const card = completedCard(t, mid)
    const old = legacyCoupon(t, otherMember ? member(t) : mid, card, minutesAfter)
    expect((await reconcile()).stampRewardsIssued).toBe(1)
    expect(issuedState(card)).toBe('true:true:false')
    expect(cardCoupon(card)).not.toBe(`true:${old}`)
    expect(couponCount(mid)).toBe(otherMember ? 1 : 2)
  })

  it('r2 M1: the reward_redeem write fails on a staff completion -> issued, one WhatsApp, the next card opens', async () => {
    const mid = member(t)
    await staffScan(t, mid)
    vi.mocked(createEvent).mockRejectedValueOnce(new Error('createEvent: canceling statement due to statement timeout'))
    expect((await staffScan(t, mid)).completed).toBe(true)
    const card = completedCardOf(mid)
    expect(issuedState(card)).toBe('true:true:false')
    expect(vi.mocked(messaging.sendTextMessage)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(messaging.sendImageMessage)).toHaveBeenCalledTimes(1)
    expect(openCards(mid)).toBe(1)
  })
})
