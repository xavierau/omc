// EATS-001 spec AC-2..AC-4, threat R3 (restaurant scoping in the query) and
// R5 (allow-listed member fields only), R8 (bad body -> 400, no write).
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/infrastructure/supabase/client', async () => {
  const f = await import('./fixture')
  return { createServerSupabaseClient: () => f.db.current.client }
})
vi.mock('@/application/emit-event', () => ({ emitEvent: vi.fn().mockResolvedValue('evt-1') }))

import { filtersOf, type RecordedQuery } from '@/test-utils/recording-supabase'
import { POST } from '../member/query/route'
import { setup, post, authed, writes, memberRow, couponRow, rpcArgs, db, REST_A, MEMBER_ID, PHONE } from './fixture'

const future = new Date(Date.now() + 86_400_000).toISOString()
const past = new Date(Date.now() - 86_400_000).toISOString()

/** `coupons` is what eats365_member_coupons returns: the DB has already filtered and limited them (review G3). */
function withMember(member: unknown, coupons: unknown[] = []) {
  return setup((q) => {
    if (q.table === 'members') return { data: member ? [member] : [] }
    if (q.table === 'rpc:eats365_member_coupons') return { data: coupons }
    return undefined
  })
}

function withMembers(rows: unknown[]) {
  return setup((q) => (q.table === 'members' ? { data: rows } : undefined))
}

const membersQuery = () => db.current.queries.find((q) => q.table === 'members')!

describe('AC-3: member by phone or id', () => {
  it('phone with country code -> 0 with the member, points and redeemable coupons', async () => {
    const ctx = withMember(memberRow(), [
      couponRow({ id: 'c-10', discount_type: 'percentage', discount_value: 10, expires_at: future }),
      couponRow({ id: 'c-20', discount_type: 'fixed_amount', discount_value: 20 }),
      couponRow({ id: 'c-ix', discount_type: null, discount_value: null, pos_discount_code: 'ref_id' }),
      couponRow({ id: 'c-old', expires_at: past }),
      couponRow({ id: 'c-used', status: 'redeemed' }),
      couponRow({ id: 'c-max', max_uses: 1, current_uses: 1 }),
    ])
    const res = await POST(post({ identifier_type: 'phone_number', identifier: PHONE }, authed(ctx)))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.message_code).toBe(0)
    expect(body.metadata).toEqual({})
    expect(body.member).toMatchObject({
      member_id: MEMBER_ID, phone_number: PHONE, first_name: 'Test Diner', last_name: '',
      point_balance: 120, accumulated_points: 120,
    })
    const list = body.member.coupon_list
    expect(list.map((c: { coupon_id: string }) => c.coupon_id)).toEqual(['c-10', 'c-20', 'c-ix'])
    expect(list[0]).toMatchObject({ offer_list: [{ offer_type: 1, discount_percentage: 10 }], has_end_time: true, end_time: Date.parse(future) })
    expect(list[1].offer_list).toEqual([{ offer_type: 2, discount_amount: 20 }])
    expect(list[2]).toMatchObject({ is_referring_store_defined_discount: true, discount_code: 'ref_id' })
    expect(filtersOf(membersQuery())).toEqual(
      expect.arrayContaining([`eq:restaurant_id=${REST_A}`, `in:phone=${[PHONE, PHONE.slice(1)]}`])
    )
  })

  it('member_id -> looked up by (restaurant_id, id)', async () => {
    const ctx = withMember(memberRow())
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    expect(body.message_code).toBe(0)
    expect(filtersOf(membersQuery())).toEqual(expect.arrayContaining([`eq:restaurant_id=${REST_A}`, `eq:id=${MEMBER_ID}`]))
  })

  it('coupons come from eats365_member_coupons, scoped to this restaurant and member, at most 50', async () => {
    const ctx = withMember(memberRow(), [couponRow({ id: 's-free', type: 'shared' })])
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    expect(body.member.coupon_list.map((c: { coupon_id: string }) => c.coupon_id)).toEqual(['s-free'])
    expect(rpcArgs('eats365_member_coupons')).toEqual({ p_restaurant_id: REST_A, p_member_id: MEMBER_ID, p_limit: 50 })
  })
})

describe('review G3 (AC-3): the limit applies to redeemable coupons, not to every coupon the member holds', () => {
  it('60 unusable coupons ahead of 1 valid one -> the valid one is listed', async () => {
    const unusable = Array.from({ length: 60 }, (_, i) => couponRow({ id: `dead-${i}`, expires_at: past }))
    const valid = couponRow({ id: 'c-valid', expires_at: future })
    const limitOf = (q: RecordedQuery) => Number(q.calls.find(([m]) => m === 'limit')?.[1] ?? Infinity)
    const ctx = setup((q) => {
      if (q.table === 'members') return { data: [memberRow()] }
      // Postgres semantics of each path: a raw table read returns the first `limit` rows as stored;
      // the RPC filters for redeemability before it limits.
      if (q.table === 'coupons') return { data: [...unusable, valid].slice(0, limitOf(q)) }
      if (q.table === 'rpc:eats365_member_coupons') return { data: [valid] }
      return undefined
    })
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    expect(body.member.coupon_list.map((c: { coupon_id: string }) => c.coupon_id)).toEqual(['c-valid'])
  })
})

describe('review G5: a phone held in both forms resolves to one member, deterministically', () => {
  const LEGACY_ID = '1a000000-0000-4000-8000-0000000000aa'
  const legacy = memberRow({ id: LEGACY_ID, phone: PHONE.slice(1), joined_at: '2025-01-01T00:00:00Z' })
  const plus = memberRow({ joined_at: '2026-01-01T00:00:00Z' })

  it('the "+" row wins even when the legacy row is older and listed first', async () => {
    const ctx = withMembers([legacy, plus])
    const body = await (await POST(post({ identifier_type: 'phone_number', identifier: PHONE }, authed(ctx)))).json()
    expect(body.member.member_id).toBe(MEMBER_ID)
    expect(membersQuery().calls).toEqual(expect.arrayContaining([['order', 'joined_at', { ascending: true }]]))
  })

  it('only the legacy row -> that member', async () => {
    const ctx = withMembers([legacy])
    const body = await (await POST(post({ identifier_type: 'phone_number', identifier: PHONE }, authed(ctx)))).json()
    expect(body.member.member_id).toBe(LEGACY_ID)
  })
})

describe('review F4 (AC-3): only coupons the till can apply are listed', () => {
  it('no offer and no pos_discount_code -> not listed; a POS code alone, or a positive discount, is', async () => {
    const ctx = withMember(memberRow(), [
      couponRow({ id: 'c-bare', discount_type: null, discount_value: null }),
      couponRow({ id: 'c-zero', discount_type: 'fixed_amount', discount_value: 0 }),
      couponRow({ id: 'c-blank-code', discount_type: null, discount_value: null, pos_discount_code: '  ' }),
      couponRow({ id: 'c-code', discount_type: null, discount_value: null, pos_discount_code: 'ref_id' }),
      couponRow({ id: 'c-pct', discount_type: 'percentage', discount_value: 15 }),
    ])
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    expect(body.member.coupon_list.map((c: { coupon_id: string }) => c.coupon_id)).toEqual(['c-code', 'c-pct'])
  })
})

describe('r6 bug B (AC-3): a possible but unassigned HK number is looked up, still by exact match', () => {
  // The Eats365 test center's member: +852 90000000 is possible (8 digits after 852) but not
  // valid in libphonenumber's metadata (unassigned range), so a validity check returned 1000.
  it.each(['+85290000000', '+852 90000000', '85290000000'])('%s -> the member stored as +85290000000', async (identifier) => {
    const ctx = withMember(memberRow({ phone: '+85290000000' }))
    const body = await (await POST(post({ identifier_type: 'phone_number', identifier }, authed(ctx)))).json()
    expect(body.message_code).toBe(0)
    expect(filtersOf(membersQuery())).toContain('in:phone=+85290000000,85290000000')
  })

  it('an impossible length is still not looked up', async () => {
    const ctx = withMember(memberRow())
    const body = await (await POST(post({ identifier_type: 'phone_number', identifier: '+852 9000' }, authed(ctx)))).json()
    expect(body.message_code).toBe(1000)
    expect(db.current.queries.filter((q) => q.table === 'members')).toEqual([])
  })
})

describe('r9 (test-center script 2026-12-04): phone_number is the stored E.164, no space', () => {
  // runTest builds the expected phone as '+' + dial code + national number, with no space.
  it.each(['+85290000000', '+85261234567', '+447700900123'])('stored %s -> returned unchanged', async (stored) => {
    const ctx = withMember(memberRow({ phone: stored }))
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    expect(body.member.phone_number).toBe(stored)
  })

  it.each(['85290000000', 'not-a-phone', ''])('unparseable stored %j -> unchanged', async (stored) => {
    const ctx = withMember(memberRow({ phone: stored }))
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    expect(body.member.phone_number).toBe(stored)
  })

  it('the lookup still matches the stored E.164 forms', async () => {
    const ctx = withMember(memberRow({ phone: '+85290000000' }))
    await POST(post({ identifier_type: 'phone_number', identifier: '+852 90000000' }, authed(ctx)))
    expect(filtersOf(membersQuery())).toContain('in:phone=+85290000000,85290000000')
  })
})

describe('r7 (owner test run 2026-12-04): an empty identifier is not found, not a bad request', () => {
  it.each([
    ['phone_number', ''], ['phone_number', '   '], ['member_id', ''], ['member_id', ' \t '],
  ])('%s %j -> HTTP 200 code 1000, no member, no query', async (identifier_type, identifier) => {
    const ctx = withMember(memberRow())
    const res = await POST(post({ identifier_type, identifier }, authed(ctx)))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message_code: 1000, message: 'Member is not found' })
    expect(db.current.queries.filter((q) => q.table === 'members')).toEqual([])
  })

  it('auth still runs first: no key -> 401', async () => {
    const ctx = withMember(memberRow())
    const res = await POST(post({ identifier_type: 'member_id', identifier: '' }, { sid: ctx.sid, 'x-real-ip': ctx.ip }))
    expect(res.status).toBe(401)
  })

  it('other schema failures stay 400: identifier null, or over 200 characters', async () => {
    for (const identifier of [null, 'x'.repeat(201)]) {
      const ctx = withMember(memberRow())
      expect((await POST(post({ identifier_type: 'member_id', identifier }, authed(ctx)))).status).toBe(400)
    }
  })
})

describe('AC-4 + R3: not found, or another restaurant -> 1000', () => {
  it('no member in this restaurant (the query is scoped to it) -> 1000', async () => {
    const ctx = withMember(null)
    const body = await (await POST(post({ identifier_type: 'phone_number', identifier: '+85261230000' }, authed(ctx)))).json()
    expect(body).toEqual({ message_code: 1000, message: 'Member is not found' })
    expect(filtersOf(membersQuery())).toContain(`eq:restaurant_id=${REST_A}`)
  })

  it('a phone that is not a phone, or a member_id that is not ours -> 1000 without a query', async () => {
    const ctx = withMember(memberRow())
    for (const body of [
      { identifier_type: 'phone_number', identifier: 'abc' },
      { identifier_type: 'member_id', identifier: 'M-123' },
    ]) {
      expect((await (await POST(post(body, authed(ctx)))).json()).message_code).toBe(1000)
    }
    expect(db.current.queries.filter((q) => q.table === 'members')).toEqual([])
  })
})

describe('R5: only the allow-listed member fields', () => {
  it('member keys are exactly the allow-list; no dob, gender, email, remarks, credit', async () => {
    const ctx = withMember({ ...memberRow(), email: 'x@example.test', date_of_birth: '1990-01-01', gender: 'F', preferred_language: 'en' })
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    expect(Object.keys(body).sort()).toEqual(['member', 'message_code', 'metadata'])
    expect(Object.keys(body.member).sort()).toEqual([
      'accumulated_points', 'coupon_list', 'first_name', 'last_name', 'member_id', 'member_plan', 'phone_number', 'point_balance',
    ])
    expect(body.member).not.toHaveProperty('gender')
    expect(body.member).not.toHaveProperty('date_of_birth')
  })
})

describe('owner 2026-12-04: every found member carries one fixed member plan with no discount', () => {
  it('found member -> member_plan "Member" / 會員 / 会员, discount_off 0, code standard', async () => {
    const ctx = withMember(memberRow())
    const body = await (await POST(post({ identifier_type: 'phone_number', identifier: PHONE }, authed(ctx)))).json()
    expect(body.message_code).toBe(0)
    expect(body.member.member_plan).toEqual({
      name: { default: 'Member', tc: '會員', sc: '会员', en: 'Member' },
      discount_off: 0,
      non_discountable_product_code_list: [],
      code: 'standard',
    })
    expect(body.member.first_name).toBe('Test Diner')
    expect(body.member.last_name).toBe('')
  })

  it('not found -> 1000 with no member and no member_plan', async () => {
    const ctx = withMember(null)
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    expect(body.message_code).toBe(1000)
    expect(body).not.toHaveProperty('member')
    expect(body).not.toHaveProperty('member_plan')
  })
})

describe('R8: a malformed body -> HTTP 400, nothing read or written', () => {
  it.each([
    ['not JSON', '{nope'],
    ['bad identifier_type', { identifier_type: 'email', identifier: 'a@b.c' }],
    ['missing identifier', { identifier_type: 'phone_number' }],
    ['over 64 KB', { identifier_type: 'member_id', identifier: MEMBER_ID, pad: 'x'.repeat(70_000) }],
  ])('%s', async (_n, body) => {
    const ctx = withMember(memberRow())
    const res = await POST(post(body, authed(ctx)))
    expect(res.status).toBe(400)
    expect(db.current.queries.filter((q) => q.table !== 'pos_integrations')).toEqual([])
    expect(writes()).toEqual([])
  })
})

describe('r6 diagnostics: a schema failure logs its shape in one line, never a value', () => {
  async function invalidLine(body: unknown): Promise<string> {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const ctx = withMember(memberRow())
      expect((await POST(post(body, authed(ctx)))).status).toBe(400)
      const lines = info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('status=invalid'))
      expect(lines).toHaveLength(1)
      expect(lines[0]).not.toContain(ctx.sid)
      return lines[0]
    } finally {
      info.mockRestore()
    }
  }

  it('identifier 12345 -> zod path + code, the JSON type of each top-level key, identifier_type, no value', async () => {
    const line = await invalidLine({ identifier_type: 'member_id', identifier: 12345 })
    expect(line).toContain('[eats365] member/query ')
    expect(line).toContain('reason=schema')
    expect(line).toContain('issues=identifier:invalid_type')
    expect(line).toContain('types=identifier:number,identifier_type:string')
    expect(line).toContain('identifier_type=member_id')
    expect(line).toContain('ctype=application/json')
    expect(line).not.toContain('12345')
  })

  it('unknown keys and nested objects show as types; phones, names and long identifier_types never appear', async () => {
    const line = await invalidLine({
      identifier_type: 'x'.repeat(33), identifier: { phone: '+85261234567' }, name: 'Chan Tai Man', 'bad key\n': 1,
    })
    expect(line).toContain('identifier:object')
    // r11 (review S2): keys the schema does not know show as (other); a non-enum identifier_type as other.
    expect(line).toContain('types=(other):number,(other):string,identifier:object,identifier_type:string')
    expect(line).not.toContain('x'.repeat(33))
    expect(line).not.toMatch(/61234567|Chan|name|bad|\n/)
    expect(line).toContain('identifier_type=other')
  })

  it('review S2: a phone-shaped identifier_type is logged as other, never its digits', async () => {
    const line = await invalidLine({ identifier_type: '+852 6123 4567', identifier: 'phone_number' })
    expect(line).toContain('identifier_type=other')
    expect(line).not.toMatch(/6123|4567|852/)
  })

  it('review S2: a name-shaped identifier_type is logged as other', async () => {
    const line = await invalidLine({ identifier_type: 'Chan Tai Man', identifier: 'x' })
    expect(line).toContain('identifier_type=other')
    expect(line).not.toMatch(/Chan|Tai|Man/)
  })

  it('review S2: a key the schema does not know shows as (other), never its name', async () => {
    const line = await invalidLine({ '+85261234567': 'x', identifier_type: 'member_id' })
    expect(line).toContain('types=(other):string,identifier_type:string')
    expect(line).toContain('identifier_type=member_id')
    expect(line).not.toMatch(/61234567|852/)
  })

  it('a non-object body -> its type; not JSON -> reason=not_json', async () => {
    expect(await invalidLine([1, 2])).toContain('types=(body):array')
    expect(await invalidLine('{nope')).toContain('reason=not_json')
  })
})

describe('r10 (owner 1a): a coupon\'s stored POS offer and condition lists are returned as stored', () => {
  const itemOffer = [{ offer_type: 3, discount_percentage: 25, product_code_list: ['000001'] }]
  const qtyCondition = [{ condition_type: 3, quantity: 5 }]
  const freeItem = [{ offer_type: 5, product_code_list: ['000001'] }]
  const listed = (body: { member: { coupon_list: Array<Record<string, unknown>> } }) =>
    Object.fromEntries(body.member.coupon_list.map((c) => [c.coupon_id, c]))

  it('stored offer_list + condition_list verbatim; a coupon without them is unchanged', async () => {
    const ctx = withMember(memberRow(), [
      couponRow({ id: 'c-vi', discount_type: 'percentage', discount_value: 25, pos_offer_list: itemOffer, pos_condition_list: qtyCondition }),
      couponRow({ id: 'c-viii', discount_type: null, discount_value: null, pos_offer_list: freeItem, pos_condition_list: null }),
      couponRow({ id: 'c-plain', discount_type: 'fixed_amount', discount_value: 20 }),
    ])
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    const byId = listed(body)
    expect(Object.keys(byId)).toEqual(['c-vi', 'c-viii', 'c-plain'])
    expect(byId['c-vi']).toMatchObject({ offer_list: itemOffer, condition_list: qtyCondition })
    expect(byId['c-viii']).toMatchObject({ offer_list: freeItem, condition_list: [] })
    expect(byId['c-plain']).toMatchObject({ offer_list: [{ offer_type: 2, discount_amount: 20 }], condition_list: [] })
  })

  it('invalid stored JSON is dropped for that coupon, logged by coupon id, and the query still answers 0', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const ctx = withMember(memberRow(), [
      couponRow({ id: 'c-bad-offer', discount_type: 'percentage', discount_value: 10, pos_offer_list: [{ offer_type: 'x' }], pos_condition_list: { nope: 1 } }),
      couponRow({ id: 'c-bad-only', discount_type: null, discount_value: null, pos_offer_list: 'garbage' }),
      couponRow({ id: 'c-ok', pos_offer_list: freeItem }),
    ])
    const res = await POST(post({ identifier_type: 'phone_number', identifier: PHONE }, authed(ctx)))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.message_code).toBe(0)
    const byId = listed(body)
    // Falls back to the derived offer; a coupon whose only offer was invalid is not listed (nothing to apply).
    expect(Object.keys(byId)).toEqual(['c-bad-offer', 'c-ok'])
    expect(byId['c-bad-offer']).toMatchObject({ offer_list: [{ offer_type: 1, discount_percentage: 10 }], condition_list: [] })
    const lines = info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('pos_'))
    expect(lines.some((l) => l.includes('coupon=c-bad-offer') && l.includes('pos_offer_list'))).toBe(true)
    expect(lines.some((l) => l.includes('coupon=c-bad-offer') && l.includes('pos_condition_list'))).toBe(true)
    expect(lines.some((l) => l.includes('coupon=c-bad-only'))).toBe(true)
    for (const l of lines) expect(l).not.toContain(PHONE.slice(-8))
    info.mockRestore()
  })
})

describe('R5: coupon entries carry only the YAML coupon_list fields', () => {
  it('coupon keys are allow-listed; stored offers with extra keys are dropped', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const ctx = withMember(memberRow(), [
      couponRow({ id: 'c-1', expires_at: future, pos_offer_list: [{ offer_type: 2, discount_amount: 20, member_phone: PHONE }],
        pos_condition_list: [{ condition_type: 2, total_price: 100 }] }),
    ])
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    const [c] = body.member.coupon_list
    expect(Object.keys(c).sort()).toEqual([
      'condition_list', 'coupon_id', 'end_time', 'has_end_time', 'is_delivery_supported', 'is_dine_in_supported',
      'is_pick_up_supported', 'is_referring_store_defined_discount', 'is_verification_code_supported', 'name', 'offer_list',
    ])
    expect(c.offer_list).toEqual([{ offer_type: 1, discount_percentage: 10 }])
    expect(c.condition_list).toEqual([{ condition_type: 2, total_price: 100 }])
    expect(JSON.stringify(body)).not.toContain('member_phone')
  })
})

describe('EATS-007: a reward coupon reaches the till under the reward name', () => {
  it('reward coupon minted with title null shows its description; a promo coupon keeps its discount name', async () => {
    const ctx = withMember(memberRow(), [
      couponRow({ id: 'c-reward', type: 'reward', description: 'Free coffee' }),
      couponRow({ id: 'c-promo', description: 'Lunch deal' }),
    ])
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    const names = Object.fromEntries(body.member.coupon_list.map((c: { coupon_id: string; name: { default: string } }) => [c.coupon_id, c.name.default]))
    expect(names).toEqual({ 'c-reward': 'Free coffee', 'c-promo': '10% off' })
  })
})

// WAQ-019 (#291, owner rule 2026-12-10 / WAQ-015): STOP opts out of marketing only. An unsubscribed
// diner is still a member at the till: found by phone and by id, with points and coupons.
describe('WAQ-019: an unsubscribed member is still a member at the till', () => {
  const statusFilters = () => filtersOf(membersQuery()).filter((f) => f.startsWith('eq:status') || f.startsWith('neq:status'))

  it('by phone -> 0 with the member and points; the lookup does not filter on members.status', async () => {
    const ctx = withMember(memberRow({ status: 'unsubscribed' }), [couponRow({ id: 'c-unsub', expires_at: future })])
    const body = await (await POST(post({ identifier_type: 'phone_number', identifier: PHONE }, authed(ctx)))).json()
    expect(body.message_code).toBe(0)
    expect(body.member).toMatchObject({ member_id: MEMBER_ID, point_balance: 120 })
    expect(body.member.coupon_list.map((c: { coupon_id: string }) => c.coupon_id)).toEqual(['c-unsub'])
    expect(statusFilters()).toEqual([])
  })

  it('by member_id -> 0 with the member; the lookup does not filter on members.status', async () => {
    const ctx = withMember(memberRow({ status: 'unsubscribed' }))
    const body = await (await POST(post({ identifier_type: 'member_id', identifier: MEMBER_ID }, authed(ctx)))).json()
    expect(body.message_code).toBe(0)
    expect(body.member.member_id).toBe(MEMBER_ID)
    expect(statusFilters()).toEqual([])
  })
})
