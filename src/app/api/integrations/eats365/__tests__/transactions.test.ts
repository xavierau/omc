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
    if (q.table === 'members') return { data: member ? [member] : [] }
    const name = q.table.replace('rpc:', '')
    return name in rpcs ? { data: rpcs[name] } : undefined
  })
}

const sends = () => [
  ...Object.values(messaging).filter((f) => vi.isMockFunction(f)),
  ...Object.values(posNotify).filter((f) => vi.isMockFunction(f)),
] as Array<ReturnType<typeof vi.fn>>

beforeEach(() => {
  vi.mocked(emitEvent).mockReset().mockResolvedValue('evt-1')
})

describe('AC-8: close', () => {
  it('member + final_price 250 -> 25 points for this order reference, 0, events, no send (R4)', async () => {
    const ctx = script(memberRow(), { eats365_close_transaction: { outcome: 'closed', transaction_id: TX, points: 25, reversed_points: 0, balance: 145 } })
    const res = await close(post(CLOSE, authed(ctx)))
    expect(await res.json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_close_transaction')).toEqual({
      p_integration_id: ctx.sid, p_restaurant_id: REST_A, p_member_id: MEMBER_ID,
      p_reference_id: `sale:${ORDER_REF}`, p_amount: 250, p_points_per_dollar: 10, p_payload: CLOSE,
    })
    const member = db.current.queries.find((q) => q.table === 'members')!
    expect(filtersOf(member)).toEqual(expect.arrayContaining([`eq:restaurant_id=${REST_A}`, `eq:id=${MEMBER_ID}`]))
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

const lastVisitUpdates = () =>
  db.current.queries.filter((q) => q.table === 'members' && q.calls.some(([m]) => m === 'update'))

describe('review G7: every close with a member is a visit, points or not', () => {
  it('HK$8 close (0 points) -> last_visit_at updated, no points event', async () => {
    const ctx = script(memberRow(), { eats365_close_transaction: { outcome: 'closed', transaction_id: TX, points: 0, reversed_points: 0, balance: 120 } })
    const body = { member_id: MEMBER_ID, order: { ...CLOSE.order, final_price: 8 } }
    expect(await (await close(post(body, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(lastVisitUpdates()).toHaveLength(1)
    expect(filtersOf(lastVisitUpdates()[0])).toContain(`eq:id=${MEMBER_ID}`)
    expect(vi.mocked(emitEvent).mock.calls.map(([e]) => e.type)).not.toContain('points')
  })

  it('no member -> no last-visit write', async () => {
    const ctx = script(null, { eats365_close_transaction: { outcome: 'closed', transaction_id: TX, points: 0, reversed_points: 0, balance: null } })
    await close(post({ order: CLOSE.order }, authed(ctx)))
    expect(lastVisitUpdates()).toEqual([])
  })
})

describe('review G4: once the RPC has committed, an event failure cannot turn the answer into an error', () => {
  const boom = () => vi.mocked(emitEvent).mockRejectedValue(new Error('events insert failed'))

  it('close: emitEvent throws -> 200 code 0, the sale and last visit stand', async () => {
    boom()
    const ctx = script(memberRow(), { eats365_close_transaction: { outcome: 'closed', transaction_id: TX, points: 25, reversed_points: 0, balance: 145 } })
    const res = await close(post(CLOSE, authed(ctx)))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_close_transaction')).toBeDefined()
    expect(lastVisitUpdates()).toHaveLength(1)
  })

  it.each([
    ['void', () => voidTx, { reference_id: ORDER_REF }],
    ['refund', () => refund, { order: { reference_id: 'r-1', target_reference_id: ORDER_REF, final_price: 50 } }],
  ])('%s: emitEvent throws -> 200 code 0', async (_n, route, body) => {
    boom()
    const ctx = script(null, { eats365_reverse_points: { outcome: 'reversed', transaction_id: TX, member_id: MEMBER_ID, points: 5, balance: 0 } })
    const res = await route()(post(body, authed(ctx)))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message_code: 0 })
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
      p_target_id: `sale:${ORDER_REF}`, p_amount: null, p_points_per_dollar: 10, p_payload: { member_id: MEMBER_ID, reference_id: ORDER_REF },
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
      p_type: 'refund', p_external_id: 'refund:r-1', p_target_id: `sale:${ORDER_REF}`, p_amount: 89.5, p_points_per_dollar: 10, p_restaurant_id: REST_A,
    })
  })
})

const REVERSED = { eats365_reverse_points: { outcome: 'reversed', transaction_id: TX, member_id: MEMBER_ID, points: 12, balance: 0 } }

describe('review H2: a refund is keyed refund:<reference_id>, never in the sale namespace', () => {
  it('a refund whose reference_id equals its target -> p_external_id refund:<ref>, target the order', async () => {
    const ctx = script(null, REVERSED)
    const body = { order: { reference_id: ORDER_REF, target_reference_id: ORDER_REF, final_price: 50 } }
    expect(await (await refund(post(body, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_reverse_points')).toMatchObject({ p_type: 'refund', p_external_id: `refund:${ORDER_REF}`, p_target_id: `sale:${ORDER_REF}` })
  })
})

describe('review S1 (r11): a sale is keyed sale:<reference_id>, so no reference can look like a reversal key', () => {
  it('a close whose reference_id is refund:r-9 -> p_reference_id sale:refund:r-9', async () => {
    const ctx = script(null, { eats365_close_transaction: { outcome: 'closed', transaction_id: TX, points: 0, reversed_points: 0, balance: null } })
    expect(await (await close(post({ order: { reference_id: 'refund:r-9', final_price: 50 } }, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_close_transaction')).toMatchObject({ p_reference_id: 'sale:refund:r-9' })
  })

  it('a void of void:o-1 -> its own key void:void:o-1, target sale:void:o-1', async () => {
    const ctx = script(null, { eats365_reverse_points: { outcome: 'pending', transaction_id: TX } })
    expect(await (await voidTx(post({ reference_id: 'void:o-1' }, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_reverse_points')).toMatchObject({ p_external_id: 'void:void:o-1', p_target_id: 'sale:void:o-1' })
  })
})

describe('review H3: a refund may carry a negative final_price (the spec gives no sign rule)', () => {
  it('final_price -120 -> 0, sent to the RPC (which takes its absolute value)', async () => {
    const ctx = script(null, REVERSED)
    const body = { order: { reference_id: 'r-neg', target_reference_id: ORDER_REF, final_price: -120 } }
    const res = await refund(post(body, authed(ctx)))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_reverse_points')).toMatchObject({ p_type: 'refund', p_amount: -120 })
  })

  it('a close still refuses a negative final_price', async () => {
    const ctx = script(memberRow(), {})
    expect((await close(post({ order: { reference_id: ORDER_REF, final_price: -120 } }, authed(ctx)))).status).toBe(400)
    expect(writes()).toEqual([])
  })
})

describe('review H7: a blank member_id is a guest order', () => {
  it.each(['', '   '])('close with member_id %j -> sale recorded with no member (0 points), answers 0', async (blank) => {
    const ctx = script(memberRow(), { eats365_close_transaction: { outcome: 'closed', transaction_id: TX, points: 0, reversed_points: 0, balance: null } })
    const res = await close(post({ member_id: blank, order: CLOSE.order }, authed(ctx)))
    expect(await res.json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_close_transaction')).toMatchObject({ p_member_id: null, p_reference_id: `sale:${ORDER_REF}` })
    expect(db.current.queries.some((q) => q.table === 'members')).toBe(false)
  })

  it.each([
    ['void', () => voidTx, { member_id: '', reference_id: ORDER_REF }],
    ['refund', () => refund, { member_id: ' ', order: { reference_id: 'r-1', target_reference_id: ORDER_REF, final_price: 50 } }],
  ])('%s with a blank member_id -> 0', async (_n, route, body) => {
    const ctx = script(null, REVERSED)
    const res = await route()(post(body, authed(ctx)))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message_code: 0 })
  })
})

describe('review G9: an unexpected failure on a transaction route stays HTTP 500', () => {
  it('close RPC error -> 500', async () => {
    const ctx = setup((q) => (q.table === 'rpc:eats365_close_transaction' ? { error: { message: 'boom' } } : undefined))
    expect((await close(post(CLOSE, authed(ctx)))).status).toBe(500)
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

  const refundOrders: Array<[string, unknown]> = [
    ['huge', 100_000.01], ['huge negative', -100_000.01], ['missing', undefined], ['string', '250'],
  ]
  it.each(refundOrders)('refund with %s final_price', async (_n, price) => {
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

// EATS-004: the stamp steps after the points RPC (on real Postgres in pos-stamps.db.test.ts and
// pos-stamps.postgrest.db.test.ts). Here: which calls run them, with which keys.
describe('EATS-004: close stamps, void unstamps, refund never touches stamps', () => {
  const CAMPAIGN = '6a000000-0000-4000-8000-000000000001'
  const stampScript = (closeOut: unknown) => setup((q) => {
    if (q.table === 'members') return { data: [memberRow()] }
    if (q.table === 'stamp_campaigns') return { data: { id: CAMPAIGN, stamps_required: 8, reward_id: 'r', max_stamps_per_day: 1 } }
    if (q.table === 'rpc:eats365_close_transaction') return { data: closeOut }
    if (q.table === 'rpc:eats365_pos_stamp') return { data: { outcome: 'stamped', replay: true } }
    return undefined
  })

  it.each([
    ['closed', { outcome: 'closed', transaction_id: TX, points: 25, reversed_points: 0, balance: 145 }],
    ['duplicate (a retry completes a missed stamp)', { outcome: 'duplicate' }],
  ])('%s -> the stamp RPC with the sale key, the campaign the staff scan would use, scoped', async (_n, out) => {
    const ctx = stampScript(out)
    expect(await (await close(post(CLOSE, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_pos_stamp')).toEqual({
      p_integration_id: ctx.sid, p_restaurant_id: REST_A, p_member_id: MEMBER_ID,
      p_sale_key: `sale:${ORDER_REF}`, p_campaign_id: CAMPAIGN,
    })
    for (const send of sends()) expect(send).not.toHaveBeenCalled()
  })

  it('no member, or final_price 0 -> no stamp RPC', async () => {
    let ctx = stampScript({ outcome: 'closed', transaction_id: TX, points: 0, reversed_points: 0, balance: null })
    await close(post({ order: CLOSE.order }, authed(ctx)))
    expect(rpcArgs('eats365_pos_stamp')).toBeUndefined()
    ctx = stampScript({ outcome: 'closed', transaction_id: TX, points: 0, reversed_points: 0, balance: 120 })
    await close(post({ ...CLOSE, order: { ...CLOSE.order, final_price: 0 } }, authed(ctx)))
    expect(rpcArgs('eats365_pos_stamp')).toBeUndefined()
  })

  it('the stamp RPC fails -> still 0 (R6)', async () => {
    const ctx = setup((q) => {
      if (q.table === 'members') return { data: [memberRow()] }
      if (q.table === 'rpc:eats365_close_transaction') return { data: { outcome: 'closed', transaction_id: TX, points: 25, reversed_points: 0, balance: 145 } }
      if (q.table === 'rpc:eats365_pos_stamp') return { error: { message: 'boom' } }
      return undefined
    })
    const res = await close(post(CLOSE, authed(ctx)))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message_code: 0 })
  })

  it('void -> the unstamp RPC for that sale of this integration; refund -> none', async () => {
    let ctx = script(null, { eats365_reverse_points: { outcome: 'duplicate' }, eats365_pos_unstamp: { outcome: 'already_reversed' } })
    expect(await (await voidTx(post({ member_id: MEMBER_ID, reference_id: ORDER_REF }, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_pos_unstamp')).toEqual({ p_integration_id: ctx.sid, p_restaurant_id: REST_A, p_sale_key: `sale:${ORDER_REF}` })
    ctx = script(null, { eats365_reverse_points: { outcome: 'reversed', transaction_id: TX, member_id: MEMBER_ID, points: 5, balance: 1 } })
    await refund(post({ order: { reference_id: 'r-1', target_reference_id: ORDER_REF, final_price: 50 } }, authed(ctx)))
    expect(rpcArgs('eats365_pos_unstamp')).toBeUndefined()
    expect(rpcArgs('eats365_pos_stamp')).toBeUndefined()
  })
})

// WAQ-019 (#291): STOP is marketing-only, so an unsubscribed member still earns points at the till.
describe('WAQ-019: close for an unsubscribed member', () => {
  it('awards the points to the member; the member lookup does not filter on members.status', async () => {
    const ctx = script(memberRow({ status: 'unsubscribed' }), { eats365_close_transaction: { outcome: 'closed', transaction_id: TX, points: 25, reversed_points: 0, balance: 145 } })
    expect(await (await close(post(CLOSE, authed(ctx)))).json()).toEqual({ message_code: 0 })
    expect(rpcArgs('eats365_close_transaction')).toMatchObject({ p_member_id: MEMBER_ID, p_amount: 250 })
    const member = db.current.queries.find((q) => q.table === 'members')!
    expect(filtersOf(member).filter((f) => f.includes(':status='))).toEqual([])
    expect(vi.mocked(emitEvent).mock.calls.map(([e]) => e.type)).toEqual(['pos_transaction', 'points'])
  })
})
