import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/application/configure-pos-integration')

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { getIntegration, updateIntegration, deleteIntegration } from '@/application/configure-pos-integration'
import type { PosIntegration } from '@/domain/entities/pos-integration'
import { GET, PATCH, DELETE } from '../route'

const ALLOWED_KEYS = [
  'id',
  'restaurantId',
  'provider',
  'name',
  'status',
  'fieldMapping',
  'secretLast4',
  'createdAt',
  'updatedAt',
].sort()

const INTEGRATION: PosIntegration = {
  id: 'int-1',
  restaurantId: 'rest-1',
  provider: 'ichef',
  name: 'My POS',
  status: 'active',
  webhookSecret: 'a'.repeat(60) + 'beef',
  fieldMapping: null,
  credentials: { apiKey: 'super-secret-api-key' },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}

function ctxParams() {
  return { params: Promise.resolve({ id: 'int-1' }) }
}

function patchReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/dashboard/pos-integrations/int-1', {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

function mockRole(role: 'admin' | 'staff') {
  vi.mocked(getTenantContext).mockResolvedValue({
    userId: 'user-1',
    restaurantId: 'rest-1',
    role,
    tenantStatus: 'active',
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockRole('admin')
})

describe('GET /api/dashboard/pos-integrations/[id]', () => {
  it('looks up scoped by (id, restaurantId) and returns the public projection only', async () => {
    vi.mocked(getIntegration).mockResolvedValue(INTEGRATION)

    const res = await GET(new NextRequest('http://localhost/x'), ctxParams())
    const json = await res.json()

    expect(getIntegration).toHaveBeenCalledWith('int-1', 'rest-1')
    expect(res.status).toBe(200)
    expect(Object.keys(json.data).sort()).toEqual(ALLOWED_KEYS)
    expect(JSON.stringify(json)).not.toContain('super-secret-api-key')
    expect(JSON.stringify(json)).not.toContain(INTEGRATION.webhookSecret)
  })

  it('404s for an id the scoped query does not find (foreign tenant or unknown)', async () => {
    vi.mocked(getIntegration).mockResolvedValue(null)

    const res = await GET(new NextRequest('http://localhost/x'), ctxParams())

    expect(res.status).toBe(404)
  })

  it('does not require admin role — staff can read', async () => {
    mockRole('staff')
    vi.mocked(getIntegration).mockResolvedValue(INTEGRATION)

    const res = await GET(new NextRequest('http://localhost/x'), ctxParams())

    expect(res.status).toBe(200)
  })
})

describe('PATCH /api/dashboard/pos-integrations/[id]', () => {
  it('rejects staff with 403 and never touches the row', async () => {
    mockRole('staff')

    const res = await PATCH(patchReq({ name: 'New Name' }), ctxParams())

    expect(res.status).toBe(403)
    expect(getIntegration).not.toHaveBeenCalled()
    expect(updateIntegration).not.toHaveBeenCalled()
  })

  it('allows admin to patch an allowlisted field', async () => {
    vi.mocked(getIntegration).mockResolvedValue(INTEGRATION)
    vi.mocked(updateIntegration).mockResolvedValue(undefined)

    const res = await PATCH(patchReq({ name: 'New Name' }), ctxParams())

    expect(res.status).toBe(200)
    expect(updateIntegration).toHaveBeenCalledWith('int-1', 'rest-1', { name: 'New Name' })
  })

  it.each([
    ['webhookSecret', { webhookSecret: 'attacker-chosen-secret' }],
    ['outboundUrl', { outboundUrl: 'https://evil.example.com' }],
    ['restaurantId', { restaurantId: 'some-other-tenant' }],
    ['compound webhookSecret + status', { status: 'active', webhookSecret: 'attacker-chosen-secret' }],
  ])('rejects a PATCH containing %s with 400 unknown_field and leaves the row unchanged', async (_label, body) => {
    vi.mocked(getIntegration).mockResolvedValue(INTEGRATION)

    const res = await PATCH(patchReq(body), ctxParams())
    const json = await res.json()

    expect(res.status).toBe(400)
    expect(json.error).toBe('unknown_field')
    expect(updateIntegration).not.toHaveBeenCalled()
  })

  it('404s for a foreign-tenant id via the scoped query, before any write', async () => {
    vi.mocked(getIntegration).mockResolvedValue(null)

    const res = await PATCH(patchReq({ name: 'New Name' }), ctxParams())

    expect(res.status).toBe(404)
    expect(updateIntegration).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/dashboard/pos-integrations/[id]', () => {
  it('rejects staff with 403', async () => {
    mockRole('staff')

    const res = await DELETE(new NextRequest('http://localhost/x'), ctxParams())

    expect(res.status).toBe(403)
    expect(deleteIntegration).not.toHaveBeenCalled()
  })

  it('allows admin to delete', async () => {
    vi.mocked(getIntegration).mockResolvedValue(INTEGRATION)
    vi.mocked(deleteIntegration).mockResolvedValue(undefined)

    const res = await DELETE(new NextRequest('http://localhost/x'), ctxParams())

    expect(res.status).toBe(200)
    expect(deleteIntegration).toHaveBeenCalledWith('int-1', 'rest-1')
  })

  it('404s for a foreign-tenant id via the scoped query', async () => {
    vi.mocked(getIntegration).mockResolvedValue(null)

    const res = await DELETE(new NextRequest('http://localhost/x'), ctxParams())

    expect(res.status).toBe(404)
    expect(deleteIntegration).not.toHaveBeenCalled()
  })
})

// EATS-002 R1 + R2: on an eats365 row the generic PATCH refuses the fields only
// the dedicated routes may set (key = credentials, on/off = status); GET never
// carries the key hash.
describe('PATCH/GET /api/dashboard/pos-integrations/[id] — EATS-002 eats365 rows', () => {
  const HASH = 'd'.repeat(64)
  const EATS365: PosIntegration = {
    ...INTEGRATION,
    provider: 'eats365',
    credentials: { key_sha256: HASH, key_last4: '9f9f', key_rotated_at: '2026-12-04T02:00:00.000Z' },
  }

  it('refuses credentials with 400 and never writes', async () => {
    vi.mocked(getIntegration).mockResolvedValue(EATS365)

    const res = await PATCH(patchReq({ credentials: { key_sha256: 'e'.repeat(64) } }), ctxParams())
    const json = await res.json()

    expect(res.status).toBe(400)
    expect(json).toEqual({ error: 'eats365_managed_field', field: 'credentials' })
    expect(updateIntegration).not.toHaveBeenCalled()
  })

  it('refuses status with 400 and never writes (on/off goes through the eats365 status route)', async () => {
    vi.mocked(getIntegration).mockResolvedValue(EATS365)

    const res = await PATCH(patchReq({ status: 'inactive' }), ctxParams())

    expect(res.status).toBe(400)
    expect((await res.json()).field).toBe('status')
    expect(updateIntegration).not.toHaveBeenCalled()
  })

  it('still lets an admin rename it', async () => {
    vi.mocked(getIntegration).mockResolvedValue(EATS365)
    vi.mocked(updateIntegration).mockResolvedValue(undefined)

    const res = await PATCH(patchReq({ name: 'Causeway Bay' }), ctxParams())

    expect(res.status).toBe(200)
    expect(updateIntegration).toHaveBeenCalledWith('int-1', 'rest-1', { name: 'Causeway Bay' })
  })

  it('GET (staff) shows last4, rotated-at and host URL, never the hash', async () => {
    mockRole('staff')
    vi.mocked(getIntegration).mockResolvedValue(EATS365)

    const res = await GET(new NextRequest('http://localhost/x'), ctxParams())
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.data.eats365.keyLast4).toBe('9f9f')
    expect(json.data.eats365.keyRotatedAt).toBe('2026-12-04T02:00:00.000Z')
    expect(JSON.stringify(json)).not.toContain(HASH)
    expect(json.data.credentials).toBeUndefined()
  })
})

// EATS-002 r2 (review M4): deleting an eats365 row would cut the POS off with
// no audit and cascade away its audit trail; switching it off is the way.
describe('DELETE /api/dashboard/pos-integrations/[id] — EATS-002 eats365 rows', () => {
  it('refuses with 400 eats365_managed_field and never deletes', async () => {
    vi.mocked(getIntegration).mockResolvedValue({ ...INTEGRATION, provider: 'eats365', credentials: { key_last4: '9f9f' } })

    const res = await DELETE(new NextRequest('http://localhost/x'), ctxParams())

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'eats365_managed_field', field: 'delete' })
    expect(deleteIntegration).not.toHaveBeenCalled()
  })
})
