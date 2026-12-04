// EATS-002 R1 R2 R3: replace an Eats365 key (admin only, own restaurant only).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/application/eats365-crm/connection')

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { rotateEats365Key } from '@/application/eats365-crm/connection'
import { POST } from '../route'

const KEY = 'fedcba9876543210'.repeat(4)
const SID = '5d000000-0000-4000-8000-000000000002'

const req = () => new NextRequest(`http://localhost/api/dashboard/pos-integrations/${SID}/eats365/rotate-key`, { method: 'POST' })
const params = () => ({ params: Promise.resolve({ id: SID }) })

function mockRole(role: 'admin' | 'staff') {
  vi.mocked(getTenantContext).mockResolvedValue({
    userId: 'user-1', restaurantId: 'rest-1', role, tenantStatus: 'active',
  } as never)
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  mockRole('admin')
})

describe('POST /api/dashboard/pos-integrations/[id]/eats365/rotate-key', () => {
  it('R1: staff get 403 and the key is not replaced', async () => {
    mockRole('staff')

    const res = await POST(req(), params())

    expect(res.status).toBe(403)
    expect(rotateEats365Key).not.toHaveBeenCalled()
  })

  it('R3: an id the caller\'s restaurant does not own answers 404', async () => {
    vi.mocked(rotateEats365Key).mockResolvedValue({ ok: false, reason: 'not_found' })

    const res = await POST(req(), params())

    expect(res.status).toBe(404)
    expect(rotateEats365Key).toHaveBeenCalledWith({ integrationId: SID, restaurantId: 'rest-1', actorUserId: 'user-1' })
  })

  it('R2: admin gets the new key once, no-store; logs never carry it', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}))
    vi.mocked(rotateEats365Key).mockResolvedValue({ ok: true, sid: SID, key: KEY })

    const res = await POST(req(), params())

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { sid: SID, key: KEY } })
    expect(res.headers.get('cache-control')).toBe('no-store')
    for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain(KEY)
  })

  it('500 with a generic message when the write fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(rotateEats365Key).mockRejectedValue(new Error('db down'))

    const res = await POST(req(), params())

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'rotate_failed' })
  })

  it('M1: a concurrent replace answers 409 with no key in the body', async () => {
    vi.mocked(rotateEats365Key).mockResolvedValue({ ok: false, reason: 'conflict' })

    const res = await POST(req(), params())

    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body).toEqual({ error: 'conflict' })
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})
