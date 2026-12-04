// EATS-002 R1 R2 R5: the one route that creates an Eats365 integration.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/application/eats365-crm/connection')

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { connectEats365 } from '@/application/eats365-crm/connection'
import { POST } from '../route'

const KEY = '0123456789abcdef'.repeat(4)
const SID = '5d000000-0000-4000-8000-000000000001'
const HOST = 'https://app.ohmyclient.io/api/integrations/eats365'

function req(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/dashboard/pos-integrations/eats365', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function mockRole(role: 'admin' | 'staff') {
  vi.mocked(getTenantContext).mockResolvedValue({
    userId: 'user-1', restaurantId: 'rest-1', role, tenantStatus: 'active',
  } as never)
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  mockRole('admin')
  vi.mocked(connectEats365).mockResolvedValue({ sid: SID, key: KEY, hostUrl: HOST })
})

describe('POST /api/dashboard/pos-integrations/eats365', () => {
  it('R1: staff get 403 and nothing is created', async () => {
    mockRole('staff')

    const res = await POST(req({ name: 'Central' }))

    expect(res.status).toBe(403)
    expect(connectEats365).not.toHaveBeenCalled()
  })

  it('admin: 201 with SID, key and host URL once, no-store, scoped to the caller\'s restaurant and actor', async () => {
    const res = await POST(req({ name: '  Central  ' }))
    const json = await res.json()

    expect(res.status).toBe(201)
    expect(json).toEqual({ data: { sid: SID, key: KEY, hostUrl: HOST } })
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(connectEats365).toHaveBeenCalledWith({ restaurantId: 'rest-1', name: 'Central', actorUserId: 'user-1' })
  })

  it('400 on a missing, blank or too-long name; nothing is created', async () => {
    for (const body of [{}, { name: '   ' }, { name: 42 }, { name: 'x'.repeat(101) }, 'not json']) {
      const res = await POST(req(body))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('invalid_name')
    }
    expect(connectEats365).not.toHaveBeenCalled()
  })

  it('R2: nothing it logs carries the key, on success or failure', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    await POST(req({ name: 'Central' }))
    vi.mocked(connectEats365).mockRejectedValueOnce(new Error('insert failed'))
    const failed = await POST(req({ name: 'Central' }))

    expect(failed.status).toBe(500)
    expect(JSON.stringify(await failed.json())).not.toContain(KEY)
    for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain(KEY)
  })
})
