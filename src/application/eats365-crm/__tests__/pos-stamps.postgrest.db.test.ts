/**
 * EATS-004 AC-1, AC-2, AC-3, AC-5, AC-6 (threat R5-R7) through the real routes: /transaction/close,
 * /transaction/void and /member/query, called with this run's own Eats365 Sid and Key, unmocked down
 * to supabase-js + PostgREST + the migration-104/107 RPCs on a LOCAL Supabase. WhatsApp sends, the QR
 * upload and the tenant guard are faked; the stamp repository is the real one, wrapped so a test can
 * make one call fail. The Key stays in memory and is never printed.
 *
 *   set -a; . ~/.config/omc-eats365-tunnel/local-supabase.env; set +a
 *   RUN_DB_TESTS=1 PGPORT=<local supabase db port> \
 *     npx vitest run src/application/eats365-crm/__tests__/pos-stamps.postgrest.db.test.ts
 *
 * Runs only when NEXT_PUBLIC_SUPABASE_URL is local. Fake data only; cleanup deletes only the
 * restaurants this run created and their rows.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest'
import { NextRequest } from 'next/server'
import { localSupabaseUrl } from '../../../../scripts/eats365-crm-setup-guard'

vi.mock('@/infrastructure/whatsapp/messaging', () => ({
  sendTextMessage: vi.fn(async () => ({ ok: true })),
  sendImageMessage: vi.fn(async () => ({ ok: true })),
  sendInteractiveButtons: vi.fn(async () => ({ ok: true })),
  sendInteractiveList: vi.fn(async () => ({ ok: true })),
  sendCtaUrlButton: vi.fn(async () => ({ ok: true })),
  sendInteractiveFlow: vi.fn(async () => ({ ok: true })),
}))
vi.mock('@/infrastructure/supabase/storage', () => ({ uploadCouponQr: vi.fn(async () => 'https://qr.invalid/x.png') }))
vi.mock('@/infrastructure/supabase/repositories/eats365-pos-stamp-repository', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/infrastructure/supabase/repositories/eats365-pos-stamp-repository')>()
  return { ...real, stampPosSale: vi.fn(real.stampPosSale) }
})

// Review S2: a switch that makes the next stamp_campaigns read answer a PostgREST error, as a
// transient network / pool failure would. Every other table and RPC goes to the real client.
const campaignReadFault = vi.hoisted(() => ({ armed: false }))
vi.mock('@/infrastructure/supabase/client', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/infrastructure/supabase/client')>()
  const failing = (): unknown => new Proxy(() => undefined, {
    get: (_t, prop) => (prop === 'then'
      ? (ok: (v: unknown) => unknown) => ok({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })
      : () => failing()),
  })
  return {
    ...real,
    createServerSupabaseClient: () => {
      const client = real.createServerSupabaseClient()
      return new Proxy(client, {
        get: (target, prop, receiver) => (prop === 'from'
          ? (table: string) => {
              if (table === 'stamp_campaigns' && campaignReadFault.armed) { campaignReadFault.armed = false; return failing() }
              return target.from(table)
            }
          : Reflect.get(target, prop, receiver)),
      })
    },
  }
})

import * as messaging from '@/infrastructure/whatsapp/messaging'
import { stampPosSale } from '@/infrastructure/supabase/repositories/eats365-pos-stamp-repository'
import { POST as closeRoute } from '@/app/api/integrations/eats365/transaction/close/route'
import { POST as voidRoute } from '@/app/api/integrations/eats365/transaction/void/route'
import { POST as memberQuery } from '@/app/api/integrations/eats365/member/query/route'
import { applyStampUseCase } from '@/application/apply-stamp-use-case'
import { connectEats365 } from '../connection'

const RUN = process.env.RUN_DB_TESTS === '1' && localSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL) !== null
const d = RUN ? describe : describe.skip

const PG = ['-X', '-h', process.env.PGHOST ?? '127.0.0.1', '-p', process.env.PGPORT ?? '54322', '-U', process.env.PGUSER ?? 'postgres', '-d', process.env.PGDATABASE ?? 'postgres']
const psql = (sql: string) =>
  execFileSync('psql', [...PG, '-v', 'ON_ERROR_STOP=1', '-qtAc', sql], { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? 'postgres' }, encoding: 'utf8' }).trim()

interface Till { rid: string; sid: string; key: string; campaignId: string | null }
const created: string[] = []

/** A fake restaurant, its Eats365 connection and (optionally) an active stamp campaign. */
async function till(campaign: { required: number; cap: number } | null): Promise<Till> {
  const rid = randomUUID()
  psql(`INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('${rid}', 'EATS-004', 'eats004-pg-${rid}', '+85290000000')`)
  created.push(rid)
  const { sid, key } = await connectEats365({ restaurantId: rid, name: 'EATS-004 test', actorUserId: randomUUID() })
  if (!campaign) return { rid, sid, key, campaignId: null }
  const rw = randomUUID(), campaignId = randomUUID()
  psql(`INSERT INTO rewards (id, restaurant_id, name, points_cost, discount_type, discount_value) VALUES ('${rw}', '${rid}', 'Free coffee', 0, 'fixed_amount', 30)`)
  psql(`INSERT INTO stamp_campaigns (id, restaurant_id, name, stamps_required, reward_id, status, max_stamps_per_day)
        VALUES ('${campaignId}', '${rid}', 'Coffee card', ${campaign.required}, '${rw}', 'active', ${campaign.cap})`)
  return { rid, sid, key, campaignId }
}

function member(t: Till): string {
  const mid = randomUUID()
  psql(`INSERT INTO members (id, restaurant_id, phone, name, points_balance, status)
        VALUES ('${mid}', '${t.rid}', '+8529${mid.slice(0, 7).replace(/\D/g, '1')}', 'Diner', 0, 'active')`)
  return mid
}

const call = (route: (r: NextRequest) => Promise<Response>, t: Till, body: unknown) =>
  route(new NextRequest('http://localhost/api/integrations/eats365/x', {
    method: 'POST', headers: { sid: t.sid, authorization: t.key, 'content-type': 'application/json', 'x-real-ip': '10.9.9.9' },
    body: JSON.stringify(body),
  })).then((r) => r.json())

const close = (t: Till, mid: string | null, ref: string, price = 120) =>
  call(closeRoute, t, { member_id: mid, order: { reference_id: ref, final_price: price, payment_list: [] } })
const voidBill = (t: Till, mid: string, ref: string) => call(voidRoute, t, { member_id: mid, reference_id: ref })
const query = (t: Till, mid: string) => call(memberQuery, t, { identifier_type: 'member_id', identifier: mid })

const inProgress = (mid: string) => psql(`SELECT COALESCE(string_agg(stamps_count::text, ','), '-') FROM member_stamp_cards WHERE member_id = '${mid}' AND status = 'in_progress'`)
const points = (mid: string) => Number(psql(`SELECT points_balance FROM members WHERE id = '${mid}'`))
const sends = () => Object.values(messaging).filter((f) => vi.isMockFunction(f)) as Array<ReturnType<typeof vi.fn>>

d('EATS-004: stamps from POS bills through the real routes', { timeout: 60_000 }, () => {
  let stamps: Till
  let fastCard: Till
  let noCampaign: Till

  beforeAll(async () => {
    stamps = await till({ required: 5, cap: 1 })
    fastCard = await till({ required: 2, cap: 2 })
    noCampaign = await till(null)
  })

  beforeEach(() => {
    for (const send of sends()) send.mockClear()
  })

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

  it('AC-1: a paid bill for a member -> 0, 1 stamp, points as today; a guest bill -> no stamp', async () => {
    const mid = member(stamps)
    expect(await close(stamps, mid, `ac1-${mid}`, 120)).toEqual({ message_code: 0 })
    expect(inProgress(mid)).toBe('1')
    expect(points(mid)).toBe(12)
    expect(await close(stamps, null, `ac1-guest-${mid}`, 120)).toEqual({ message_code: 0 })
    expect(inProgress(mid)).toBe('1')
  })

  it('AC-2 (R6): the stamp step throws -> close still answers 0 with points; the retry stamps once', async () => {
    const mid = member(stamps), ref = `ac2-${mid}`
    vi.mocked(stampPosSale).mockRejectedValueOnce(new Error('eats365_pos_stamp: 57014'))
    expect(await close(stamps, mid, ref)).toEqual({ message_code: 0 })
    expect(points(mid)).toBe(12)
    expect(inProgress(mid)).toBe('-')
    expect(await close(stamps, mid, ref)).toEqual({ message_code: 0 })
    expect(await close(stamps, mid, ref)).toEqual({ message_code: 0 })
    expect(inProgress(mid)).toBe('1')
    expect(points(mid)).toBe(12)
  })

  it('S2 (R6): the campaign read fails on the first close -> undecided, the retry stamps exactly once', async () => {
    const mid = member(stamps), ref = `s2-${mid}`
    campaignReadFault.armed = true
    expect(await close(stamps, mid, ref)).toEqual({ message_code: 0 })
    expect(campaignReadFault.armed).toBe(false)
    expect(points(mid)).toBe(12)
    expect(inProgress(mid)).toBe('-')
    expect(psql(`SELECT COALESCE(stamp_outcome, 'NULL') FROM pos_transactions WHERE external_transaction_id = 'sale:${ref}'`)).toBe('NULL')
    expect(await close(stamps, mid, ref)).toEqual({ message_code: 0 })
    expect(await close(stamps, mid, ref)).toEqual({ message_code: 0 })
    expect(inProgress(mid)).toBe('1')
    expect(psql(`SELECT stamp_outcome FROM pos_transactions WHERE external_transaction_id = 'sale:${ref}'`)).toBe('stamped')
    expect(points(mid)).toBe(12)
  })

  it('M5: a replayed stamp decision is logged as a replay, the first one is not', async () => {
    const mid = member(stamps), ref = `m5-${mid}`
    const info = vi.spyOn(console, 'info')
    try {
      await close(stamps, mid, ref)
      await close(stamps, mid, ref)
      const lines = info.mock.calls.map(([l]) => String(l)).filter((l) => l.includes('stamp=') && l.includes(`ref=${ref}`))
      expect(lines).toHaveLength(2)
      expect(lines[0]).toContain('stamp=stamped replay=false')
      expect(lines[1]).toContain('stamp=stamped replay=true')
    } finally {
      info.mockRestore()
    }
  })

  it('AC-3: void takes the bill\'s stamp back once', async () => {
    const mid = member(stamps), ref = `ac3-${mid}`
    await close(stamps, mid, ref)
    expect(inProgress(mid)).toBe('1')
    expect(await voidBill(stamps, mid, ref)).toEqual({ message_code: 0 })
    expect(inProgress(mid)).toBe('0')
    expect(await voidBill(stamps, mid, ref)).toEqual({ message_code: 0 })
    expect(inProgress(mid)).toBe('0')
    expect(psql(`SELECT count(*) FROM events WHERE member_id = '${mid}' AND type = 'stamp_reversal'`)).toBe('1')
  })

  it('AC-6 (R5): /member/query shows stamp progress in extra_information, only name and counts', async () => {
    const mid = member(stamps)
    const before = await query(stamps, mid)
    expect(before.member.extra_information).toEqual([progress('0/5 — Coffee card')])
    await close(stamps, mid, `ac6-${mid}`)
    const after = await query(stamps, mid)
    expect(after.member.extra_information).toEqual([progress('1/5 — Coffee card')])
  })

  it('AC-6: no stampable campaign -> extra_information omitted', async () => {
    const mid = member(noCampaign)
    await close(noCampaign, mid, `nocamp-${mid}`)
    const out = await query(noCampaign, mid)
    expect(out.message_code).toBe(0)
    expect(out.member).not.toHaveProperty('extra_information')
  })

  it('AC-5 (R7): the completing POS stamp mints the reward coupon, listed by /member/query; nothing is sent', async () => {
    const mid = member(fastCard)
    await close(fastCard, mid, `ac5-a-${mid}`)
    await close(fastCard, mid, `ac5-b-${mid}`)
    const coupons = psql(`SELECT type || '|' || description || '|' || discount_type || '|' || discount_value::int || '|' || (expires_at > now() + interval '29 days')
                            FROM coupons WHERE member_id = '${mid}'`)
    expect(coupons).toBe('reward|Free coffee|fixed_amount|30|true')
    const out = await query(fastCard, mid)
    expect(out.member.coupon_list).toHaveLength(1)
    expect(psql(`SELECT string_agg(status || ':' || stamps_count, ',' ORDER BY created_at) FROM member_stamp_cards WHERE member_id = '${mid}'`)).toBe('completed:2,in_progress:0')
    expect(psql(`SELECT count(*) FROM events WHERE member_id = '${mid}' AND type = 'reward_redeem'`)).toBe('1')
    expect(out.member.extra_information).toEqual([progress('0/2 — Coffee card')])
    expect(sends().length).toBeGreaterThan(0)
    for (const send of sends()) expect(send).not.toHaveBeenCalled()
  })

  it('AC-5: a staff-scan completion still sends the reward as before', async () => {
    const mid = member(fastCard)
    const base = { restaurantId: fastCard.rid, memberId: mid, campaignId: fastCard.campaignId!, actorUserId: randomUUID(), maxPerDay: 2, phone: '+85291234567', phoneNumberId: 'pn', language: 'en' }
    await applyStampUseCase(base)
    const out = await applyStampUseCase(base)
    expect(out.completed).toBe(true)
    expect(vi.mocked(messaging.sendTextMessage)).toHaveBeenCalled()
    expect(vi.mocked(messaging.sendImageMessage)).toHaveBeenCalled()
    expect(psql(`SELECT count(*) FROM coupons WHERE member_id = '${mid}' AND type = 'reward'`)).toBe('1')
  })
})

function progress(value: string) {
  return { title: { default: 'Stamps', en: 'Stamps', tc: '印花', sc: '印花' }, value }
}
