// EATS-001 r10: the setup script seeds exactly the Eats365 test center's nine coupons
// (main's read of the test-center page script, 2026-12-04), each valid against the YAML schema.
import { describe, it, expect } from 'vitest'
import { TEST_COUPONS, SCRIPT_TITLES, seedCoupons } from './eats365-crm-setup-coupons'
import { PosConditionList, PosOfferList } from '@/application/eats365-crm/pos-terms'

const EXPECTED = {
  I: { offers: [{ offer_type: 1, discount_percentage: 10 }], conditions: null },
  II: { offers: [{ offer_type: 1, discount_percentage: 15 }], conditions: [{ condition_type: 1, quantity: 2, product_code_list: ['000001'] }] },
  III: { offers: [{ offer_type: 2, discount_amount: 20 }], conditions: null },
  IV: { offers: [{ offer_type: 2, discount_amount: 25 }], conditions: [{ condition_type: 2, total_price: 100 }] },
  V: { offers: [{ offer_type: 3, discount_percentage: 20, product_code_list: ['000001'] }], conditions: null },
  VI: { offers: [{ offer_type: 3, discount_percentage: 25, product_code_list: ['000001'] }], conditions: [{ condition_type: 3, quantity: 5 }] },
  VII: { offers: [{ offer_type: 4, discount_amount: 10, product_code_list: ['000001', '000002'] }], conditions: null },
  VIII: { offers: [{ offer_type: 5, product_code_list: ['000001'] }], conditions: null },
  IX: { offers: null, conditions: null },
}

describe('the nine test-center coupons', () => {
  it('labels I-IX, distinct titles', () => {
    expect(TEST_COUPONS.map((c) => c.label)).toEqual(Object.keys(EXPECTED))
    expect(new Set(SCRIPT_TITLES).size).toBe(9)
  })

  it.each(TEST_COUPONS.map((c) => [c.label, c] as const))('%s stores exactly the test center definition', (label, c) => {
    expect({ offers: c.offers, conditions: c.conditions }).toEqual(EXPECTED[label as keyof typeof EXPECTED])
    if (c.offers) expect(PosOfferList.parse(c.offers)).toEqual(c.offers)
    if (c.conditions) expect(PosConditionList.parse(c.conditions)).toEqual(c.conditions)
  })

  it('IX is the POS discount code ref_id; I-VIII have none', () => {
    expect(TEST_COUPONS.filter((c) => c.posDiscountCode !== null).map((c) => [c.label, c.posDiscountCode])).toEqual([['IX', 'ref_id']])
  })
})

/** An in-memory `coupons` table answering the lookup's eq/gt filters, and recording inserts. */
function fakeDb(rows: Array<Record<string, unknown>>) {
  const inserted: Array<Record<string, unknown>> = []
  const lookup = () => {
    let found = rows
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => { found = found.filter((r) => r[k] === v); return q },
      gt: (k: string, v: string) => { found = found.filter((r) => String(r[k]) > v); return q },
      order: () => q,
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: found, error: null }).then(ok),
    }
    return q
  }
  const from = () => ({
    ...lookup(),
    insert: (row: Record<string, unknown>) => {
      inserted.push(row)
      return { select: () => ({ single: async () => ({ data: { id: `new-${inserted.length}` }, error: null }) }) }
    },
  })
  return { db: { from } as unknown as Parameters<typeof seedCoupons>[0], inserted }
}

describe('review N1 (r11): a default run reuses a script coupon only while it is still unused', () => {
  const owner = { restaurantId: 'r-1', memberId: 'm-1' }
  const I = TEST_COUPONS[0]
  const existing = (id: string, status: string) => ({
    id, status, restaurant_id: 'r-1', member_id: 'm-1', title: I.title, is_active: true,
    expires_at: new Date(Date.now() + 86_400_000).toISOString(), pos_offer_list: I.offers, pos_condition_list: I.conditions,
  })

  it('an already-redeemed coupon I is not printed as the test coupon; a new one is seeded', async () => {
    const { db, inserted } = fakeDb([existing('c-redeemed', 'redeemed')])
    const out = await seedCoupons(db, owner)
    expect(out[0]).toEqual({ label: 'I', id: 'new-1' })
    expect(inserted[0]).toMatchObject({ title: I.title, status: 'active' })
  })

  it('an active one is reused', async () => {
    const { db, inserted } = fakeDb([existing('c-active', 'active')])
    const out = await seedCoupons(db, owner)
    expect(out[0]).toEqual({ label: 'I', id: 'c-active' })
    expect(inserted.map((r) => r.title)).not.toContain(I.title)
  })
})
