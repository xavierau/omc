// EATS-001 spec AC-5..AC-7: message-code mapping of the redeem / rollback
// RPC outcomes, the RPC scope (R3), the redeem event (R11) and 2005 for a bad
// body (R8). The atomicity and race behaviour of the RPCs themselves (R10) is
// proven on real Postgres in src/application/eats365-crm/__tests__/eats365-crm.db.test.ts.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/infrastructure/supabase/client', async () => {
  const f = await import('./fixture')
  return { createServerSupabaseClient: () => f.db.current.client }
})
vi.mock('@/application/emit-event', () => ({ emitEvent: vi.fn().mockResolvedValue('evt-1') }))

import { emitEvent } from '@/application/emit-event'
import { POST as redeem } from '../coupon/redeem/route'
import { POST as rollback } from '../coupon/rollback/route'
import { setup, post, authed, writes, rpcArgs, REST_A, MEMBER_ID, COUPON_ID } from './fixture'

const REF = '3a000000-0000-4000-8000-000000000001'
const REDEEM = { member_id: MEMBER_ID, coupon_id: COUPON_ID, request_token: 'tok-1' }

function withRpc(name: string, data: unknown) {
  return setup((q) => (q.table === `rpc:${name}` ? { data } : undefined))
}

beforeEach(() => {
  vi.mocked(emitEvent).mockReset().mockResolvedValue('evt-1')
})

describe('AC-5: redeem', () => {
  it('redeemable -> 0 + reference_id, scoped to this integration and restaurant, one redeem event', async () => {
    const ctx = withRpc('eats365_redeem_coupon', { outcome: 'redeemed', reference_id: REF, coupon_code: 'E365AA', coupon_type: 'promo' })
    const res = await redeem(post(REDEEM, authed(ctx)))
    expect(await res.json()).toEqual({ reference_id: REF, message_code: 0 })
    expect(rpcArgs('eats365_redeem_coupon')).toEqual({
      p_integration_id: ctx.sid, p_restaurant_id: REST_A, p_member_id: MEMBER_ID, p_coupon_id: COUPON_ID, p_request_token: 'tok-1',
    })
    expect(emitEvent).toHaveBeenCalledTimes(1)
    expect(emitEvent).toHaveBeenCalledWith(expect.objectContaining({
      restaurantId: REST_A, memberId: MEMBER_ID, type: 'redeem',
      dataJson: expect.objectContaining({ coupon_code: 'E365AA', coupon_type: 'promo', reference_id: REF }),
    }))
  })

  it('same request_token again -> the same reference_id, no second event', async () => {
    const ctx = withRpc('eats365_redeem_coupon', { outcome: 'replay', reference_id: REF })
    expect(await (await redeem(post(REDEEM, authed(ctx)))).json()).toEqual({ reference_id: REF, message_code: 0 })
    expect(emitEvent).not.toHaveBeenCalled()
  })
})

describe('AC-6: coupon not redeemable', () => {
  it.each([
    ['not_found', { message_code: 2000, message: 'Coupon is not exist' }],
    ['used', { message_code: 2001, message: 'Coupon is redeemed' }],
    ['expired', { message_code: 2005, error_message: 'This coupon has expired.' }],
    ['inactive', { message_code: 2005, error_message: 'This coupon is no longer active.' }],
    ['token_mismatch', { message_code: 2005, error_message: 'This request_token was already used for another coupon.' }],
    ['unsupported', { message_code: 2005, error_message: 'This coupon cannot be applied at the till.' }],
  ])('%s -> %o', async (outcome, expected) => {
    const ctx = withRpc('eats365_redeem_coupon', { outcome })
    expect(await (await redeem(post(REDEEM, authed(ctx)))).json()).toEqual(expected)
    expect(emitEvent).not.toHaveBeenCalled()
  })

  it('ids that cannot be ours -> 2000 without touching the DB', async () => {
    const ctx = setup()
    const body = await (await redeem(post({ ...REDEEM, coupon_id: 'COUPON-1' }, authed(ctx)))).json()
    expect(body.message_code).toBe(2000)
    expect(writes()).toEqual([])
  })
})

describe('AC-7: rollback', () => {
  it.each([
    ['rolled_back', 0],
    ['already_rolled_back', 2002],
    ['not_found', 2000],
  ])('%s -> %i, scoped by integration and restaurant', async (outcome, code) => {
    const ctx = withRpc('eats365_rollback_coupon', outcome)
    const body = await (await rollback(post({ member_id: MEMBER_ID, reference_id: REF }, authed(ctx)))).json()
    expect(body.message_code).toBe(code)
    expect(rpcArgs('eats365_rollback_coupon')).toEqual({ p_integration_id: ctx.sid, p_restaurant_id: REST_A, p_reference_id: REF, p_member_id: MEMBER_ID })
  })

  it('a reference that is not ours -> 2000 without touching the DB', async () => {
    const ctx = setup()
    expect((await (await rollback(post({ reference_id: 'abc' }, authed(ctx)))).json()).message_code).toBe(2000)
    expect(writes()).toEqual([])
  })
})

describe('review H6: rollback member_id is nullish and, when given, must be the redemption\'s member', () => {
  it.each([
    ['absent', {}],
    ['null', { member_id: null }],
    ['blank', { member_id: '  ' }],
  ])('member_id %s -> rolled back with p_member_id null', async (_n, extra) => {
    const ctx = withRpc('eats365_rollback_coupon', 'rolled_back')
    const res = await rollback(post({ ...extra, reference_id: REF }, authed(ctx)))
    expect(await res.json()).toEqual({ message_code: 0, message: 'Normal' })
    expect(rpcArgs('eats365_rollback_coupon')).toMatchObject({ p_reference_id: REF, p_member_id: null })
  })

  it('a member_id that cannot be ours -> 2000 without touching the DB', async () => {
    const ctx = setup()
    const body = await (await rollback(post({ member_id: 'M-1', reference_id: REF }, authed(ctx)))).json()
    expect(body.message_code).toBe(2000)
    expect(writes()).toEqual([])
  })
})

describe('r8: request_token is optional (Eats365 YAML lists no required field); absent, null, empty or blank -> no token', () => {
  const NO_TOKEN = { member_id: MEMBER_ID, coupon_id: COUPON_ID }
  it.each([
    ['absent', NO_TOKEN],
    ['null', { ...NO_TOKEN, request_token: null }],
    ['empty', { ...NO_TOKEN, request_token: '' }],
    ['blank', { ...NO_TOKEN, request_token: '   ' }],
  ])('token %s -> redeemed with p_request_token null, 0 + reference_id', async (_n, body) => {
    const ctx = withRpc('eats365_redeem_coupon', { outcome: 'redeemed', reference_id: REF, coupon_code: 'E365AA', coupon_type: 'promo' })
    const res = await redeem(post(body, authed(ctx)))
    expect(await res.json()).toEqual({ reference_id: REF, message_code: 0 })
    expect(rpcArgs('eats365_redeem_coupon')).toEqual({
      p_integration_id: ctx.sid, p_restaurant_id: REST_A, p_member_id: MEMBER_ID, p_coupon_id: COUPON_ID, p_request_token: null,
    })
  })

  it('no token on an already-redeemed coupon -> 2001', async () => {
    const ctx = withRpc('eats365_redeem_coupon', { outcome: 'used' })
    expect(await (await redeem(post(NO_TOKEN, authed(ctx)))).json()).toEqual({ message_code: 2001, message: 'Coupon is redeemed' })
    expect(emitEvent).not.toHaveBeenCalled()
  })
})

describe('R8: a malformed coupon body -> 200 with message_code 2005, no write', () => {
  it.each([
    ['not JSON', redeem, '{'],
    ['token not a string', redeem, { ...REDEEM, request_token: 12345 }],
    ['no coupon_id', redeem, { member_id: MEMBER_ID, request_token: 'tok-1' }],
    ['rollback without reference', rollback, { member_id: MEMBER_ID }],
  ])('%s', async (_n, route, body) => {
    const ctx = setup()
    const res = await route(post(body, authed(ctx)))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message_code: 2005, error_message: 'Invalid request' })
    expect(writes()).toEqual([])
  })
})

describe('review G4: a redeem event failure after the RPC committed still answers 0 with the reference', () => {
  it('emitEvent throws -> 200, reference_id, message_code 0', async () => {
    vi.mocked(emitEvent).mockRejectedValue(new Error('events insert failed'))
    const ctx = withRpc('eats365_redeem_coupon', { outcome: 'redeemed', reference_id: REF, coupon_code: 'E365AA', coupon_type: 'promo' })
    const res = await redeem(post(REDEEM, authed(ctx)))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ reference_id: REF, message_code: 0 })
  })
})

describe('review G9: an unexpected failure on a coupon route -> 200 with message_code 2005', () => {
  it.each([
    ['redeem', redeem, 'eats365_redeem_coupon', REDEEM],
    ['rollback', rollback, 'eats365_rollback_coupon', { member_id: MEMBER_ID, reference_id: REF }],
  ])('%s RPC error', async (_n, route, rpc, body) => {
    const ctx = setup((q) => (q.table === `rpc:${rpc}` ? { error: { message: 'boom' } } : undefined))
    const res = await route(post(body, authed(ctx)))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message_code: 2005, error_message: 'Temporarily unavailable, please retry' })
  })
})
