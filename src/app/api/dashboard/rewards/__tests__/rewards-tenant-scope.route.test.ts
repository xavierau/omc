import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { inMemorySupabase, type Row } from '../../__tests__/in-memory-supabase'

const db = vi.hoisted(() => ({ client: null as unknown }))

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/infrastructure/supabase/client', () => ({
  createServerSupabaseClient: () => db.client,
}))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { PUT, DELETE } from '../route'

function rewardRow(id: string, restaurantId: string): Row {
  return {
    id, restaurant_id: restaurantId, name: `Reward ${id}`, points_cost: 100,
    discount_type: 'percentage', discount_value: 10, coupon_expiry_days: 30,
    is_active: true, sort_order: 0, updated_at: '2026-01-01T00:00:00Z',
  }
}

const RW_A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const RW_B = 'bbbbbbbb-0000-4000-8000-00000000000b'

let rewards: Row[]

function req(method: 'PUT' | 'DELETE', body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/dashboard/rewards', {
    method, body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  rewards = [rewardRow(RW_A, 'rest-a'), rewardRow(RW_B, 'rest-b')]
  db.client = inMemorySupabase({ rewards }, { uuidColumns: ['id'] })
  vi.mocked(getTenantContext).mockResolvedValue({
    userId: 'user-a', restaurantId: 'rest-a', role: 'admin', tenantStatus: 'active',
  } as never)
})

describe('PUT /api/dashboard/rewards — tenant scope', () => {
  it('404s for another restaurant\'s reward and leaves it unchanged', async () => {
    const before = { ...rewards[1] }

    const res = await PUT(req('PUT', { id: RW_B, name: 'Hijacked', pointsCost: 1 }))

    expect(res.status).toBe(404)
    expect(rewards[1]).toEqual(before)
  })

  it('updates the caller\'s own reward as before', async () => {
    const res = await PUT(req('PUT', { id: RW_A, name: 'Renamed' }))
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json).toMatchObject({ id: RW_A, restaurantId: 'rest-a', name: 'Renamed' })
    expect(rewards[0].name).toBe('Renamed')
  })
})

describe('DELETE /api/dashboard/rewards — tenant scope', () => {
  it('404s for another restaurant\'s reward and leaves it active', async () => {
    const res = await DELETE(req('DELETE', { id: RW_B }))

    expect(res.status).toBe(404)
    expect(rewards[1].is_active).toBe(true)
  })

  it('deactivates the caller\'s own reward as before', async () => {
    const res = await DELETE(req('DELETE', { id: RW_A }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
    expect(rewards[0].is_active).toBe(false)
  })
})

describe('PUT/DELETE /api/dashboard/rewards — malformed id', () => {
  it('PUT answers 404 for a non-uuid id', async () => {
    const res = await PUT(req('PUT', { id: 'not-a-uuid', name: 'X' }))

    expect(res.status).toBe(404)
  })

  it('DELETE answers 404 for a non-uuid id', async () => {
    const res = await DELETE(req('DELETE', { id: 'not-a-uuid' }))

    expect(res.status).toBe(404)
  })
})
