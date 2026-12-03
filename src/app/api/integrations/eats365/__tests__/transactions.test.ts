// EATS-001 spec AC-8..AC-10: close / void / refund call the migration-104 RPCs
// with POINTS_PER_DOLLAR and the integration's scope (R3); no
// WhatsApp or other send (R4); bad totals change nothing (R8); events (R11).
// The cap and idempotency inside the RPCs (R9) are proven on real Postgres in
// src/application/eats365-crm/__tests__/eats365-crm.db.test.ts.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/infrastructure/supabase/client', async () => {
  const f = await import('./fixture')
  return { createServerSupabaseClient: () => f.db.current.client }
})
vi.mock('@/application/emit-event', () => ({ emitEvent: vi.fn().mockResolvedValue('evt-1') }))
vi.mock('@/infrastructure/whatsapp/messaging')
vi.mock('@/application/helpers/process-pos-transaction')

import { emitEvent } from '@/application/emit-event'
import * as messaging from '@/infrastructure/whatsapp/messaging'
import * as posNotify from '@/application/helpers/process-pos-transaction'
import { filtersOf } from '@/test-utils/recording-supabase'
import { POST as close } from '../transaction/close/route'
import { POST as voidTx } from '../transaction/void/route'
import { POST as refund } from '../transaction/refund/route'
import { setup, post, authed, writes, rpcArgs, memberRow, db, REST_A, MEMBER_ID } from './fixture'

const TX = '4a000000-0000-4000-8000-000000000001'
const ORDER_REF = '5a000000-0000-4000-8000-000000000001'
const CLOSE = { member_id: MEMBER_ID, order: { reference_id: ORDER_REF, final_price: 250, order_number: 'A12', payment_list: [] } }

function script(member: unknown, rpcs: Record<string, unknown>) {
  return setup((q) => {
    if (q.table === 'members') return { data: member }
    const name = q.table.replace('rpc:', '')
    return name in rpcs ? { data: rpcs[name] } : undefined
  })
}

const sends = () => [
  ...Object.values(messaging).filter((f) => vi.isMockFunction(f)),
  ...Object.values(posNotify).filter((f) => vi.isMockFunction(f)),
] as Array<ReturnType<typeof vi.fn>>

beforeEach(() => vi.mocked(emitEvent).mockClear())

describe('AC-8: close', () => {
  it('member + final_price 250 -> 25 points for this order reference, 0, events, no send (R4)', async () => {
    const ctx = script(memberRow(), { eats365_close_transaction: { outcome: 'closed', transaction_id: TX, points: 25, reversed_points: 0, balance: 145 } })
    const res = await close(post(CLOSE, authed(ctx)))
    expect(await res.json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_close_transaction')).toEqual({
      p_integration_id: ctx.sid, p_restaurant_id: REST_A, p_member_id: MEMBER_ID,
      p_reference_id: ORDER_REF, p_amount: 250, p_points_per_dollar: 10, p_payload: CLOSE,
    })
    const member = db.current.queries.find((q) => q.table === 'members')!
    expect(filtersOf(member)).toEqual(expect.arrayContaining([`eq:restaurant_id=${REST_A}`, `eq:id=${MEMBER_ID}`, 'eq:status=active']))
    expect(vi.mocked(emitEvent).mock.calls.map(([e]) => e.type)).toEqual(['pos_transaction', 'points'])
    expect(vi.mocked(emitEvent).mock.calls[1][0].dataJson).toMatchObject({ amount: 25, transaction_id: TX })
    expect(sends().length).toBeGreaterThan(0)
    for (const send of sends()) expect(send).not.toHaveBeenCalled()
  })

  it('the same reference again -> 0, nothing more', async () => {
    const ctx = script(memberRow(), { eats365_close_transaction: { outcome: 'duplicate' } })
    expect(await (await close(post(CLOSE, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(emitEvent).not.toHaveBeenCalled()
    expect(db.current.queries.some((q) => q.table === 'members' && q.calls.some(([m]) => m === 'update'))).toBe(false)
  })

  it.each([
    ['no member_id', { order: CLOSE.order }],
    ['unknown member (or another restaurant)', CLOSE],
  ])('%s -> recorded with 0 points, answers 0', async (_n, body) => {
    const ctx = script(null, { eats365_close_transaction: { outcome: 'closed', transaction_id: TX, points: 0, reversed_points: 0, balance: null } })
    expect(await (await close(post(body, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_close_transaction')).toMatchObject({ p_member_id: null, p_points_per_dollar: 10 })
    expect(emitEvent).not.toHaveBeenCalled()
  })
})

describe('review F5: a close that applies an earlier void or refund', () => {
  it('emits the award and a pos_refund event for the points taken back at the close', async () => {
    const ctx = script(memberRow(), { eats365_close_transaction: { outcome: 'closed', transaction_id: TX, points: 25, reversed_points: 25, balance: 120 } })
    expect(await (await close(post(CLOSE, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(vi.mocked(emitEvent).mock.calls.map(([e]) => e.type)).toEqual(['pos_transaction', 'points', 'pos_refund'])
    expect(vi.mocked(emitEvent).mock.calls[2][0]).toMatchObject({
      memberId: MEMBER_ID, dataJson: { points_deducted: 25, reason: 'pending_reversal', transaction_id: TX, balance_after: 120 },
    })
  })
})

describe('AC-9: void', () => {
  it('voids the order reference with its own idempotency key, scoped (R3), event when points came back', async () => {
    const ctx = script(null, { eats365_reverse_points: { outcome: 'reversed', transaction_id: TX, member_id: MEMBER_ID, points: 25, balance: 120 } })
    expect(await (await voidTx(post({ member_id: MEMBER_ID, reference_id: ORDER_REF }, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_reverse_points')).toEqual({
      p_integration_id: ctx.sid, p_restaurant_id: REST_A, p_type: 'void', p_external_id: `void:${ORDER_REF}`,
      p_target_id: ORDER_REF, p_amount: null, p_points_per_dollar: 10, p_payload: { member_id: MEMBER_ID, reference_id: ORDER_REF },
    })
    expect(emitEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'pos_refund', memberId: MEMBER_ID, dataJson: expect.objectContaining({ points_deducted: 25, reason: 'void' }) }))
  })

  it.each(['pending', 'duplicate'])('%s -> 0, no event', async (outcome) => {
    const ctx = script(null, { eats365_reverse_points: { outcome, ...(outcome === 'pending' ? { transaction_id: TX } : {}) } })
    expect(await (await voidTx(post({ reference_id: ORDER_REF }, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(emitEvent).not.toHaveBeenCalled()
  })
})

describe('AC-10: refund', () => {
  it('sends the refund total and POINTS_PER_DOLLAR (the RPC sums refunds, review F8), keyed by the refund reference', async () => {
    const ctx = script(null, { eats365_reverse_points: { outcome: 'reversed', transaction_id: TX, member_id: MEMBER_ID, points: 8, balance: 0 } })
    const body = { member_id: MEMBER_ID, order: { reference_id: 'r-1', target_reference_id: ORDER_REF, final_price: 89.5 } }
    expect(await (await refund(post(body, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_reverse_points')).toMatchObject({
      p_type: 'refund', p_external_id: 'r-1', p_target_id: ORDER_REF, p_amount: 89.5, p_points_per_dollar: 10, p_restaurant_id: REST_A,
    })
  })
})

describe('R8: bad totals -> HTTP 400, no points, no write', () => {
  const orders: Array<[string, unknown]> = [
    ['negative', -1], ['huge', 100_000.01], ['missing', undefined], ['string', '250'],
  ]
  it.each(orders)('close with %s final_price', async (_n, price) => {
    const ctx = script(memberRow(), {})
    const res = await close(post({ member_id: MEMBER_ID, order: { reference_id: ORDER_REF, final_price: price } }, authed(ctx)))
    expect(res.status).toBe(400)
    expect(writes()).toEqual([])
  })

  it('NaN / Infinity cannot arrive as JSON numbers; as text they are not JSON -> 400', async () => {
    const ctx = script(memberRow(), {})
    const res = await close(post(`{"order":{"reference_id":"x","final_price":NaN}}`, authed(ctx)))
    expect(res.status).toBe(400)
    expect(writes()).toEqual([])
  })

  it.each(orders)('refund with %s final_price', async (_n, price) => {
    const ctx = script(null, {})
    const res = await refund(post({ order: { reference_id: 'r', target_reference_id: ORDER_REF, final_price: price } }, authed(ctx)))
    expect(res.status).toBe(400)
    expect(writes()).toEqual([])
  })

  it('void without reference_id -> 400', async () => {
    const ctx = script(null, {})
    expect((await voidTx(post({ member_id: MEMBER_ID }, authed(ctx)))).status).toBe(400)
    expect(writes()).toEqual([])
  })
})
