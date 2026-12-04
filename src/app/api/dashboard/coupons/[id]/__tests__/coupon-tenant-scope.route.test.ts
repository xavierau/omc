import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { inMemorySupabase, type Row } from '../../../__tests__/in-memory-supabase'

const db = vi.hoisted(() => ({ client: null as unknown }))

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/infrastructure/supabase/client', () => ({
  createServerSupabaseClient: () => db.client,
}))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { GET, PATCH } from '../route'

function couponRow(id: string, restaurantId: string, code: string): Row {
  return {
    id, restaurant_id: restaurantId, type: 'promo', code, status: 'active',
    member_id: null, expires_at: null, redeemed_at: null,
    discount_type: 'percentage', discount_value: 10, max_uses: null,
    current_uses: 0, is_active: true, is_chargeable: true, title: null,
    description: `Coupon ${code}`, campaign_id: null, created_at: '2026-01-01T00:00:00Z',
  }
}

let coupons: Row[]

function params(id: string) {
  return { params: Promise.resolve({ id }) }
}

function patchReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/dashboard/coupons/x', {
    method: 'PATCH', body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  coupons = [couponRow('c-a', 'rest-a', 'AAA111'), couponRow('c-b', 'rest-b', 'BBB222')]
  db.client = inMemorySupabase({
    coupons,
    coupon_redemptions: [{ id: 'r-1', coupon_id: 'c-a' }, { id: 'r-2', coupon_id: 'c-b' }],
  })
  vi.mocked(getTenantContext).mockResolvedValue({
    userId: 'user-a', restaurantId: 'rest-a', role: 'admin', tenantStatus: 'active',
  } as never)
})

describe('GET /api/dashboard/coupons/[id] — tenant scope', () => {
  it('404s for another restaurant\'s coupon and returns none of its data', async () => {
    const res = await GET(new NextRequest('http://localhost/x'), params('c-b'))
    const text = await res.text()

    expect(res.status).toBe(404)
    expect(text).not.toContain('BBB222')
    expect(text).not.toContain('rest-b')
  })

  it('returns the caller\'s own coupon with its redemption count as before', async () => {
    const res = await GET(new NextRequest('http://localhost/x'), params('c-a'))
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.coupon).toMatchObject({ id: 'c-a', code: 'AAA111', restaurantId: 'rest-a' })
    expect(json.redemptionCount).toBe(1)
  })
})

describe('PATCH /api/dashboard/coupons/[id] — tenant scope', () => {
  it('404s for another restaurant\'s coupon and leaves it unchanged', async () => {
    const before = { ...coupons[1] }

    const res = await PATCH(patchReq({ description: 'Hijacked', isActive: false }), params('c-b'))

    expect(res.status).toBe(404)
    expect(coupons[1]).toEqual(before)
  })

  it('updates the caller\'s own coupon as before', async () => {
    const res = await PATCH(patchReq({ description: 'Updated' }), params('c-a'))
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json).toMatchObject({ id: 'c-a', description: 'Updated' })
    expect(coupons[0].description).toBe('Updated')
  })

  it('still answers 400 for an invalid change on the caller\'s own coupon', async () => {
    const res = await PATCH(patchReq({ maxUses: 0 }), params('c-a'))

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Max uses must be at least 1.' })
  })
})
