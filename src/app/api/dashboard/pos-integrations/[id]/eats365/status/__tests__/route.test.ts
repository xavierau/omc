// EATS-002 R1 R3: switch an Eats365 integration on/off (admin only, own restaurant only).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/application/eats365-crm/connection')

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { setEats365Status } from '@/application/eats365-crm/connection'
import { POST } from '../route'

const SID = '5d000000-0000-4000-8000-000000000003'

const req = (body: unknown) => new NextRequest(`http://localhost/api/dashboard/pos-integrations/${SID}/eats365/status`, {
  method: 'POST',
  body: JSON.stringify(body),
})
const params = () => ({ params: Promise.resolve({ id: SID }) })

function mockRole(role: 'admin' | 'staff') {
  vi.mocked(getTenantContext).mockResolvedValue({
    userId: 'user-1', restaurantId: 'rest-1', role, tenantStatus: 'active',
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  mockRole('admin')
})

describe('POST /api/dashboard/pos-integrations/[id]/eats365/status', () => {
  it('R1: staff get 403 and the status is unchanged', async () => {
    mockRole('staff')

    const res = await POST(req({ status: 'inactive' }), params())

    expect(res.status).toBe(403)
    expect(setEats365Status).not.toHaveBeenCalled()
  })

  it('400 on anything but active/inactive', async () => {
    for (const status of [undefined, 'paused', true]) {
      const res = await POST(req({ status }), params())
      expect(res.status).toBe(400)
    }
    expect(setEats365Status).not.toHaveBeenCalled()
  })

  it('R3: an id the caller\'s restaurant does not own answers 404', async () => {
    vi.mocked(setEats365Status).mockResolvedValue({ ok: false, reason: 'not_found' })

    const res = await POST(req({ status: 'inactive' }), params())

    expect(res.status).toBe(404)
  })

  it('admin switches it, scoped to the caller\'s restaurant and actor', async () => {
    vi.mocked(setEats365Status).mockResolvedValue({ ok: true, status: 'inactive' })

    const res = await POST(req({ status: 'inactive' }), params())

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { status: 'inactive' } })
    expect(setEats365Status).toHaveBeenCalledWith({
      integrationId: SID, restaurantId: 'rest-1', actorUserId: 'user-1', status: 'inactive',
    })
  })

  it('M1: a concurrent change answers 409 and nothing is changed', async () => {
    vi.mocked(setEats365Status).mockResolvedValue({ ok: false, reason: 'conflict' })

    const res = await POST(req({ status: 'inactive' }), params())

    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'conflict' })
  })
})
