import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { inMemorySupabase, type Row } from '../../__tests__/in-memory-supabase'

const db = vi.hoisted(() => ({ client: null as unknown }))

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/infrastructure/supabase/client', () => ({
  createServerSupabaseClient: () => db.client,
}))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { POST } from '../route'

let coupons: Row[]

function postReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/dashboard/coupons', {
    method: 'POST', body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  coupons = []
  db.client = inMemorySupabase({
    coupons,
    members: [
      { id: 'm-a', restaurant_id: 'rest-a', points_balance: 0 },
      { id: 'm-b', restaurant_id: 'rest-b', points_balance: 0 },
    ],
  })
  vi.mocked(getTenantContext).mockResolvedValue({
    userId: 'user-a', restaurantId: 'rest-a', role: 'admin', tenantStatus: 'active',
  } as never)
})

describe('POST /api/dashboard/coupons — member tenant scope', () => {
  it('refuses another restaurant\'s member and writes no coupon', async () => {
    const res = await POST(postReq({ type: 'promo', code: 'SAVE10', memberId: 'm-b' }))

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Member not found.' })
    expect(coupons).toHaveLength(0)
  })

  it('creates a coupon for the caller\'s own member as before', async () => {
    const res = await POST(postReq({ type: 'promo', code: 'SAVE10', memberId: 'm-a' }))

    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ code: 'SAVE10', memberId: 'm-a', restaurantId: 'rest-a' })
    expect(coupons).toEqual([expect.objectContaining({ member_id: 'm-a', restaurant_id: 'rest-a' })])
  })

  it('creates a coupon with no member as before', async () => {
    const res = await POST(postReq({ type: 'promo', code: 'SAVE10' }))

    expect(res.status).toBe(201)
    expect(coupons).toEqual([expect.objectContaining({ member_id: null, restaurant_id: 'rest-a' })])
  })
})
