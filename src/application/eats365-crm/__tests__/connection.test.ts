// EATS-002 R3 R4 R5: connect, replace the key and switch on/off, against an
// in-memory pos_integrations table that the real P1 `authenticateEats365`
// reads, so "old key 401 / new key 200 / off 401 / on 200" is proven on the
// same rows the dashboard writes.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { PosIntegration } from '@/domain/entities/pos-integration'

const rows = new Map<string, PosIntegration>()
let nextId = 0

vi.mock('@/infrastructure/supabase/repositories/pos-integration-repository', () => ({
  createPosIntegration: vi.fn(async (input: Omit<PosIntegration, 'id' | 'createdAt' | 'updatedAt'>) => {
    nextId += 1
    const id = `5d000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`
    rows.set(id, { ...input, id, createdAt: 'c', updatedAt: 'u' })
    return id
  }),
  findPosIntegrationById: vi.fn(async (id: string) => rows.get(id) ?? null),
  findPosIntegrationByIdForRestaurant: vi.fn(async (id: string, restaurantId: string) => {
    const row = rows.get(id)
    return row && row.restaurantId === restaurantId ? row : null
  }),
  // r2 (M1, M2): compare-and-set, as the real repository does it in one UPDATE.
  updatePosIntegrationIfMatches: vi.fn(async (
    id: string, restaurantId: string, updates: Partial<PosIntegration>,
    expected: { status?: PosIntegration['status']; keySha256?: string | null },
  ) => {
    const row = rows.get(id)
    if (!row || row.restaurantId !== restaurantId) return false
    if (expected.status !== undefined && row.status !== expected.status) return false
    if ('keySha256' in expected && (row.credentials?.key_sha256 ?? null) !== expected.keySha256) return false
    rows.set(id, { ...row, ...updates })
    return true
  }),
}))

vi.mock('@/infrastructure/supabase/repositories/integration-settings-audit-repository', () => ({
  recordIntegrationSettingsAudit: vi.fn().mockResolvedValue(undefined),
}))

import { recordIntegrationSettingsAudit } from '@/infrastructure/supabase/repositories/integration-settings-audit-repository'
import { findPosIntegrationByIdForRestaurant, updatePosIntegrationIfMatches } from '@/infrastructure/supabase/repositories/pos-integration-repository'
import { authenticateEats365 } from '../authenticate'
import { connectEats365, rotateEats365Key, setEats365Status } from '../connection'

const auth = (sid: string, key: string) => authenticateEats365({ sid, authorization: key, ip: '203.0.113.9' })
const audit = () => vi.mocked(recordIntegrationSettingsAudit).mock.calls.map((c) => c[0])

beforeEach(() => {
  rows.clear()
  vi.clearAllMocks()
})

describe('connectEats365', () => {
  it('creates an active eats365 integration whose shown key authenticates; stores hash + last4 + rotated-at only', async () => {
    const { sid, key, hostUrl } = await connectEats365({ restaurantId: 'rest-a', name: 'Central', actorUserId: 'admin-a' })

    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(hostUrl).toMatch(/^https:\/\/.+\/api\/integrations\/eats365$/)
    expect((await auth(sid, key)).ok).toBe(true)
    const stored = rows.get(sid)!
    expect(stored).toMatchObject({ provider: 'eats365', status: 'active', name: 'Central', restaurantId: 'rest-a' })
    expect(Object.keys(stored.credentials!).sort()).toEqual(['key_last4', 'key_rotated_at', 'key_sha256'])
    expect(stored.credentials!.key_last4).toBe(key.slice(-4))
    expect(JSON.stringify(stored)).not.toContain(key)
  })

  it('R5: records the connect with the actor, never the key', async () => {
    const { sid, key } = await connectEats365({ restaurantId: 'rest-a', name: 'Central', actorUserId: 'admin-a' })

    expect(audit()).toEqual([
      expect.objectContaining({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-a', field: 'eats365_key', oldValue: null }),
    ])
    expect(JSON.stringify(audit())).not.toContain(key)
  })
})

describe('rotateEats365Key', () => {
  it('R4: the old key stops at once and the new key works', async () => {
    const { sid, key: oldKey } = await connectEats365({ restaurantId: 'rest-a', name: 'Central', actorUserId: 'admin-a' })

    const rotated = await rotateEats365Key({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-a' })

    if (!rotated.ok) throw new Error('rotate failed')
    expect(rotated.key).not.toBe(oldKey)
    expect(await auth(sid, oldKey)).toEqual({ ok: false, status: 401 })
    expect((await auth(sid, rotated.key)).ok).toBe(true)
    expect(rows.get(sid)!.credentials!.key_last4).toBe(rotated.key.slice(-4))
  })

  it('R5: records old and new last4 with the actor, never either key', async () => {
    const { sid, key: oldKey } = await connectEats365({ restaurantId: 'rest-a', name: 'Central', actorUserId: 'admin-a' })
    const rotated = await rotateEats365Key({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-b' })
    if (!rotated.ok) throw new Error('rotate failed')
    const { key } = rotated

    expect(audit()[1]).toMatchObject({
      integrationId: sid, actorUserId: 'admin-b', field: 'eats365_key', oldValue: oldKey.slice(-4), newValue: key.slice(-4),
    })
    expect(JSON.stringify(audit())).not.toContain(key)
    expect(JSON.stringify(audit())).not.toContain(oldKey)
  })

  it('R3: another restaurant\'s integration id is not found and is left unchanged', async () => {
    const { sid, key } = await connectEats365({ restaurantId: 'rest-b', name: 'B', actorUserId: 'admin-b' })
    vi.mocked(updatePosIntegrationIfMatches).mockClear()

    const result = await rotateEats365Key({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-a' })

    expect(result).toEqual({ ok: false, reason: 'not_found' })
    expect(updatePosIntegrationIfMatches).not.toHaveBeenCalled()
    expect((await auth(sid, key)).ok).toBe(true)
  })

  it('M1: a key replaced between the read and the write -> conflict, no key returned, no audit, the other key still works', async () => {
    const { sid } = await connectEats365({ restaurantId: 'rest-a', name: 'Central', actorUserId: 'admin-a' })
    const stale = rows.get(sid)!
    const winner = await rotateEats365Key({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-b' })
    if (!winner.ok) throw new Error('rotate failed')
    vi.mocked(findPosIntegrationByIdForRestaurant).mockResolvedValueOnce(stale)
    vi.mocked(recordIntegrationSettingsAudit).mockClear()

    const loser = await rotateEats365Key({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-a' })

    expect(loser).toEqual({ ok: false, reason: 'conflict' })
    expect(recordIntegrationSettingsAudit).not.toHaveBeenCalled()
    expect((await auth(sid, winner.key)).ok).toBe(true)
  })

  it('M2: an integration deleted between the read and the write -> not_found, no key, no audit', async () => {
    const { sid } = await connectEats365({ restaurantId: 'rest-a', name: 'Central', actorUserId: 'admin-a' })
    const read = rows.get(sid)!
    rows.delete(sid)
    vi.mocked(findPosIntegrationByIdForRestaurant).mockResolvedValueOnce(read)
    vi.mocked(recordIntegrationSettingsAudit).mockClear()

    const result = await rotateEats365Key({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-a' })

    expect(result).toEqual({ ok: false, reason: 'not_found' })
    expect(recordIntegrationSettingsAudit).not.toHaveBeenCalled()
  })

  it('a non-eats365 integration of the same restaurant is not found', async () => {
    rows.set('gen-1', {
      id: 'gen-1', restaurantId: 'rest-a', provider: 'generic', name: 'g', status: 'active',
      webhookSecret: 'x', fieldMapping: null, credentials: null, createdAt: 'c', updatedAt: 'u',
    })

    expect(await rotateEats365Key({ integrationId: 'gen-1', restaurantId: 'rest-a', actorUserId: 'admin-a' })).toEqual({ ok: false, reason: 'not_found' })
    expect(rows.get('gen-1')!.credentials).toBeNull()
  })
})

describe('setEats365Status', () => {
  it('R4: off answers 401 to the POS; on again restores the same key', async () => {
    const { sid, key } = await connectEats365({ restaurantId: 'rest-a', name: 'Central', actorUserId: 'admin-a' })

    await setEats365Status({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-a', status: 'inactive' })
    expect(await auth(sid, key)).toEqual({ ok: false, status: 401 })

    await setEats365Status({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-a', status: 'active' })
    expect((await auth(sid, key)).ok).toBe(true)
  })

  it('R5: records old and new status with the actor', async () => {
    const { sid } = await connectEats365({ restaurantId: 'rest-a', name: 'Central', actorUserId: 'admin-a' })

    await setEats365Status({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-c', status: 'inactive' })

    expect(audit()[1]).toEqual(expect.objectContaining({
      integrationId: sid, actorUserId: 'admin-c', field: 'status', oldValue: 'active', newValue: 'inactive',
    }))
  })

  it('R3: another restaurant\'s integration id is not found and stays active', async () => {
    const { sid } = await connectEats365({ restaurantId: 'rest-b', name: 'B', actorUserId: 'admin-b' })

    const result = await setEats365Status({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-a', status: 'inactive' })

    expect(result).toEqual({ ok: false, reason: 'not_found' })
    expect(rows.get(sid)!.status).toBe('active')
  })

  it('M1: a status changed between the read and the write -> conflict, no audit', async () => {
    const { sid } = await connectEats365({ restaurantId: 'rest-a', name: 'Central', actorUserId: 'admin-a' })
    const stale = rows.get(sid)!
    rows.set(sid, { ...stale, status: 'inactive' })
    vi.mocked(findPosIntegrationByIdForRestaurant).mockResolvedValueOnce(stale)
    vi.mocked(recordIntegrationSettingsAudit).mockClear()

    const result = await setEats365Status({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-a', status: 'inactive' })

    expect(result).toEqual({ ok: false, reason: 'conflict' })
    expect(recordIntegrationSettingsAudit).not.toHaveBeenCalled()
  })

  it('M2: an integration deleted between the read and the write -> not_found, no audit', async () => {
    const { sid } = await connectEats365({ restaurantId: 'rest-a', name: 'Central', actorUserId: 'admin-a' })
    const read = rows.get(sid)!
    rows.delete(sid)
    vi.mocked(findPosIntegrationByIdForRestaurant).mockResolvedValueOnce(read)
    vi.mocked(recordIntegrationSettingsAudit).mockClear()

    const result = await setEats365Status({ integrationId: sid, restaurantId: 'rest-a', actorUserId: 'admin-a', status: 'inactive' })

    expect(result).toEqual({ ok: false, reason: 'not_found' })
    expect(recordIntegrationSettingsAudit).not.toHaveBeenCalled()
  })
})
