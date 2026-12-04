// EATS-001 spec AC-1, threat R1 (uniform 401, no write), R2 (no key or full
// phone in logs), R7 (429 past the per-Sid limit), plus the static-route proof.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/infrastructure/supabase/client', async () => {
  const f = await import('./fixture')
  return { createServerSupabaseClient: () => f.db.current.client }
})
vi.mock('@/application/emit-event', () => ({ emitEvent: vi.fn().mockResolvedValue('evt-1') }))

import { getSortedRoutes } from 'next/dist/shared/lib/router/utils/sorted-routes'
import { POST as memberQuery } from '../member/query/route'
import { POST as close } from '../transaction/close/route'
import { EATS365_SID_LIMIT, EATS365_SID_IP_LIMIT, EATS365_AUTH_FAILURE_LIMIT } from '@/application/eats365-crm/authenticate'
import { UNAUTHORIZED_BODY } from '../handler'
import { randomUUID } from 'node:crypto'
import type { RecordedQuery } from '@/test-utils/recording-supabase'
import { setup, post, authed, writes, memberRow, integrationRow, TEST_KEY, PHONE, db } from './fixture'

const QUERY = { identifier_type: 'phone_number', identifier: PHONE }

describe('R1: every auth failure is the same 401 and writes nothing', () => {
  const cases: Array<[string, Record<string, unknown>, (c: { sid: string; ip: string }) => Record<string, string | undefined>]> = [
    ['missing Sid', {}, (c) => ({ authorization: TEST_KEY, 'x-real-ip': c.ip })],
    ['missing Authorization', {}, (c) => ({ sid: c.sid, 'x-real-ip': c.ip })],
    ['Sid not a UUID', {}, (c) => ({ sid: 'not-a-uuid', authorization: TEST_KEY, 'x-real-ip': c.ip })],
    ['wrong key', {}, (c) => ({ ...authed(c), authorization: 'beef'.repeat(16) })],
    ['inactive integration', { status: 'inactive' }, authed],
    ['other provider (generic)', { provider: 'generic' }, authed],
    ['no stored key hash', { credentials: { webhook: 'x' } }, authed],
  ]

  it.each(cases)('%s -> 401 Unauthorized, no write', async (_name, integration, headers) => {
    const ctx = setup(undefined, integration)
    for (const route of [memberQuery, close]) {
      const res = await route(post(QUERY, headers(ctx)))
      expect(res.status).toBe(401)
      expect(await res.json()).toEqual(UNAUTHORIZED_BODY)
    }
    expect(writes()).toEqual([])
  })

  it('unknown Sid -> the same 401', async () => {
    const ctx = setup((q) => (q.table === 'pos_integrations' ? { data: null, error: { message: 'no rows' } } : undefined))
    const res = await memberQuery(post(QUERY, authed(ctx)))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual(UNAUTHORIZED_BODY)
    expect(writes()).toEqual([])
  })

  it('correct key, raw or Bearer-prefixed -> 200', async () => {
    const ctx = setup((q) => (q.table === 'members' ? { data: [memberRow()] } : undefined))
    expect((await memberQuery(post(QUERY, authed(ctx)))).status).toBe(200)
    const bearer = await memberQuery(post(QUERY, authed(ctx, { authorization: `Bearer ${TEST_KEY}` })))
    expect(bearer.status).toBe(200)
  })
})

describe('R2: logs never carry the key, the Authorization header or a full phone', () => {
  const lines: string[] = []
  beforeEach(() => {
    lines.length = 0
    for (const level of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')))
    }
  })
  afterEach(() => vi.restoreAllMocks())

  it('a failed and a successful call log a masked phone only', async () => {
    const ctx = setup((q) => (q.table === 'members' ? { data: [memberRow()] } : undefined))
    await memberQuery(post(QUERY, { ...authed(ctx), authorization: `Bearer ${'beef'.repeat(16)}` }))
    await memberQuery(post(QUERY, authed(ctx)))
    await memberQuery(post(QUERY, { ...authed(ctx), authorization: `Bearer ${TEST_KEY}` }))
    const all = lines.join('\n')
    expect(lines.length).toBeGreaterThanOrEqual(3)
    expect(all).not.toContain(TEST_KEY)
    expect(all).not.toContain('beef'.repeat(16))
    expect(all).not.toContain(PHONE)
    expect(all).not.toContain(PHONE.slice(1))
    expect(all).toContain('***4567')
  })

  it('a failing use case logs the RPC error code, not the request', async () => {
    const ctx = setup((q) => (q.table === 'rpc:eats365_close_transaction' ? { error: { message: 'boom' } } : undefined))
    const res = await close(post({ order: { reference_id: 'o-1', final_price: 10 } }, authed(ctx)))
    expect(res.status).toBe(500)
    expect(lines.join('\n')).not.toContain(TEST_KEY)
  })
})

describe('R7: rate limit per Sid', () => {
  it(`the ${EATS365_SID_LIMIT + 1}th authenticated call in a minute -> 429, before any member read`, async () => {
    const ctx = setup((q) => (q.table === 'members' ? { data: [] } : undefined))
    for (let i = 0; i < EATS365_SID_LIMIT; i++) {
      const res = await memberQuery(post(QUERY, { ...authed(ctx), 'x-real-ip': `10.9.${i % 250}.${i}` }))
      expect(res.status).toBe(200)
    }
    const members = () => db.current.queries.filter((q) => q.table === 'members').length
    const before = members()
    const over = await memberQuery(post(QUERY, { ...authed(ctx), 'x-real-ip': '10.9.9.9' }))
    expect(over.status).toBe(429)
    expect(members()).toBe(before)
    expect(writes()).toEqual([])
  })
})

describe('review F2 (R1 + R7): wrong-key floods cannot lock a restaurant\'s POS out', () => {
  const WRONG = 'beef'.repeat(16)

  it(`${EATS365_SID_LIMIT + 30} wrong-key calls with the victim Sid from one IP -> the POS on another IP still gets 200`, async () => {
    const ctx = setup((q) => (q.table === 'members' ? { data: [memberRow()] } : undefined))
    for (let i = 0; i < EATS365_SID_LIMIT + 30; i++) {
      const res = await memberQuery(post(QUERY, { ...authed(ctx), authorization: WRONG, 'x-real-ip': '10.66.6.6' }))
      expect([401, 429]).toContain(res.status) // 429 once the failure-only bucket fills (review H1)
    }
    const pos = await memberQuery(post(QUERY, authed(ctx)))
    expect(pos.status).toBe(200)
  })

  it(`the flooding IP itself is throttled after ${EATS365_SID_IP_LIMIT} calls, without a DB read`, async () => {
    const ctx = setup()
    for (let i = 0; i < EATS365_SID_IP_LIMIT; i++) {
      await memberQuery(post(QUERY, { ...authed(ctx), authorization: WRONG, 'x-real-ip': '10.77.7.7' }))
    }
    const before = db.current.queries.length
    expect((await memberQuery(post(QUERY, { ...authed(ctx), authorization: WRONG, 'x-real-ip': '10.77.7.7' }))).status).toBe(429)
    expect(db.current.queries.length).toBe(before)
  })
})

describe('review G1 (R7): the pre-auth bucket is per (Sid, IP), never shared across restaurants', () => {
  const WRONG = 'beef'.repeat(16)
  const okScript = (q: { table: string }) => (q.table === 'members' ? { data: [memberRow()] } : undefined)

  it('three restaurants at 100 calls/min each from one Eats365 egress IP -> all 300 get 200', async () => {
    const egress = '10.123.45.67'
    const idOf = (q: RecordedQuery) => String(q.calls.find(([m, col]) => m === 'eq' && col === 'id')?.[2])
    const ctx = setup((q) => (q.table === 'pos_integrations' ? { data: integrationRow(idOf(q)) } : okScript(q)))
    const sids = [ctx.sid, randomUUID(), randomUUID()]
    let ok = 0
    for (let i = 0; i < 100; i++) {
      for (const sid of sids) {
        const res = await memberQuery(post(QUERY, { sid, authorization: TEST_KEY, 'x-real-ip': egress }))
        if (res.status === 200) ok++
      }
    }
    expect(ok).toBe(300)
  })

  it(`${EATS365_SID_LIMIT * 2} wrong-key calls with the victim Sid -> the victim's ${EATS365_SID_LIMIT - 20} correct-key calls all get 200`, async () => {
    const ctx = setup(okScript)
    for (let i = 0; i < EATS365_SID_LIMIT * 2; i++) {
      expect([401, 429]).toContain((await memberQuery(post(QUERY, { ...authed(ctx), authorization: WRONG, 'x-real-ip': '10.66.1.1' }))).status)
    }
    for (let i = 0; i < EATS365_SID_LIMIT - 20; i++) {
      expect((await memberQuery(post(QUERY, authed(ctx)))).status).toBe(200)
    }
  })
})

describe('review H1 (R7): no bucket a wrong-key caller fills is consulted for a call whose key matches', () => {
  const WRONG = 'beef'.repeat(16)
  const okScript = (q: { table: string }) => (q.table === 'members' ? { data: [memberRow()] } : undefined)

  it('1300 wrong-key calls with the victim Sid from 6 IPs -> the POS\'s correct-key call still gets 200', async () => {
    const ctx = setup(okScript)
    for (let i = 0; i < 1300; i++) {
      const res = await memberQuery(post(QUERY, { ...authed(ctx), authorization: WRONG, 'x-real-ip': `10.61.0.${i % 6}` }))
      expect([401, 429]).toContain(res.status)
    }
    expect((await memberQuery(post(QUERY, authed(ctx)))).status).toBe(200)
  })

  it(`after ${EATS365_AUTH_FAILURE_LIMIT} failures in a minute a wrong key gets 429; a correct key on the same IP still gets 200`, async () => {
    const ctx = setup(okScript)
    for (let i = 0; i < EATS365_AUTH_FAILURE_LIMIT; i++) {
      expect((await memberQuery(post(QUERY, { ...authed(ctx), authorization: WRONG, 'x-real-ip': `10.62.0.${i % 6}` }))).status).toBe(401)
    }
    expect((await memberQuery(post(QUERY, { ...authed(ctx), authorization: WRONG, 'x-real-ip': '10.62.0.9' }))).status).toBe(429)
    expect((await memberQuery(post(QUERY, { ...authed(ctx), 'x-real-ip': '10.62.0.9' }))).status).toBe(200)
  })
})

describe('static routes win over the [integrationId] segment', () => {
  it('Next sorts /api/integrations/eats365/* before the dynamic sibling', () => {
    const sorted = getSortedRoutes([
      '/api/integrations/[integrationId]/members',
      '/api/integrations/eats365/member/query',
      '/api/integrations/eats365/coupon/redeem',
      '/api/integrations/[integrationId]/points/add',
    ])
    const firstDynamic = sorted.findIndex((r) => r.includes('[integrationId]'))
    expect(sorted.indexOf('/api/integrations/eats365/member/query')).toBeLessThan(firstDynamic)
    expect(sorted.indexOf('/api/integrations/eats365/coupon/redeem')).toBeLessThan(firstDynamic)
  })
})
