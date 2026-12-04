import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { inMemorySupabase, type Row } from '../../../__tests__/in-memory-supabase'

const db = vi.hoisted(() => ({ client: null as unknown }))

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/infrastructure/supabase/client', () => ({
  createServerSupabaseClient: () => db.client,
}))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { PATCH } from '../toggle/route'
import { GET } from '../redemptions/route'

function couponRow(id: string, restaurantId: string, code: string): Row {
  return {
    id, restaurant_id: restaurantId, type: 'promo', code, status: 'active',
    member_id: null, expires_at: null, redeemed_at: null,
    discount_type: 'percentage', discount_value: 10, max_uses: null,
    current_uses: 0, is_active: true, is_chargeable: true, title: null,
    description: `Coupon ${code}`, campaign_id: null, created_at: '2026-01-01T00:00:00Z',
  }
}

function redemptionRow(id: string, couponId: string, restaurantId: string, name: string): Row {
  return {
    id, coupon_id: couponId, member_id: `m-${id}`, restaurant_id: restaurantId,
    redeemed_at: '2026-02-01T00:00:00Z', members: { name },
  }
}

let coupons: Row[]

function params(id: string) {
  return { params: Promise.resolve({ id }) }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  coupons = [couponRow('c-a', 'rest-a', 'AAA111'), couponRow('c-b', 'rest-b', 'BBB222')]
  db.client = inMemorySupabase({
    coupons,
    coupon_redemptions: [
      redemptionRow('r-1', 'c-a', 'rest-a', 'Alice Own'),
      redemptionRow('r-2', 'c-b', 'rest-b', 'Bob Other'),
    ],
  })
  vi.mocked(getTenantContext).mockResolvedValue({
    userId: 'user-a', restaurantId: 'rest-a', role: 'admin', tenantStatus: 'active',
  } as never)
})

describe('PATCH /api/dashboard/coupons/[id]/toggle — tenant scope', () => {
  it('404s for another restaurant\'s coupon and leaves it unchanged', async () => {
    const before = { ...coupons[1] }

    const res = await PATCH(new NextRequest('http://localhost/x', { method: 'PATCH' }), params('c-b'))

    expect(res.status).toBe(404)
    expect(coupons[1]).toEqual(before)
  })

  it('toggles the caller\'s own coupon as before', async () => {
    const res = await PATCH(new NextRequest('http://localhost/x', { method: 'PATCH' }), params('c-a'))
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json).toMatchObject({ id: 'c-a', isActive: false })
    expect(coupons[0].is_active).toBe(false)
  })
})

describe('GET /api/dashboard/coupons/[id]/redemptions — tenant scope', () => {
  it('404s for another restaurant\'s coupon and returns none of its redemptions', async () => {
    const res = await GET(new NextRequest('http://localhost/x'), params('c-b'))
    const text = await res.text()

    expect(res.status).toBe(404)
    expect(text).not.toContain('Bob Other')
    expect(text).not.toContain('r-2')
  })

  it('lists the caller\'s own coupon redemptions as before', async () => {
    const res = await GET(new NextRequest('http://localhost/x'), params('c-a'))
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.total).toBe(1)
    expect(json.redemptions).toEqual([expect.objectContaining({ id: 'r-1', memberName: 'Alice Own' })])
  })
})
