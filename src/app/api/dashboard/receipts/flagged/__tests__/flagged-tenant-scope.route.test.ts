import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { inMemorySupabase, type Row } from '../../../__tests__/in-memory-supabase'

const db = vi.hoisted(() => ({ client: null as unknown }))

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/infrastructure/supabase/client', () => ({
  createServerSupabaseClient: () => db.client,
}))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { PATCH } from '../route'

let receipts: Row[]

function patchReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/dashboard/receipts/flagged', {
    method: 'PATCH', body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  receipts = [
    { id: 'rc-a', restaurant_id: 'rest-a', status: 'flagged' },
    { id: 'rc-b', restaurant_id: 'rest-b', status: 'flagged' },
  ]
  db.client = inMemorySupabase({ receipts })
  vi.mocked(getTenantContext).mockResolvedValue({
    userId: 'user-a', restaurantId: 'rest-a', role: 'admin', tenantStatus: 'active',
  } as never)
})

describe('PATCH /api/dashboard/receipts/flagged — tenant scope', () => {
  it('404s for another restaurant\'s receipt and leaves its status unchanged', async () => {
    const res = await PATCH(patchReq({ receiptId: 'rc-b', action: 'approve' }))

    expect(res.status).toBe(404)
    expect(receipts[1].status).toBe('flagged')
  })

  it('approves the caller\'s own receipt as before', async () => {
    const res = await PATCH(patchReq({ receiptId: 'rc-a', action: 'approve' }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
    expect(receipts[0].status).toBe('confirmed')
  })

  it('rejects the caller\'s own receipt as before', async () => {
    const res = await PATCH(patchReq({ receiptId: 'rc-a', action: 'reject' }))

    expect(res.status).toBe(200)
    expect(receipts[0].status).toBe('rejected')
  })
})
