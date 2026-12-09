// EATS-001 R1: the stored integration row holds the key's SHA-256, never the key.
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/infrastructure/supabase/repositories/pos-integration-repository', () => ({
  createPosIntegration: vi.fn().mockResolvedValue('5d000000-0000-4000-8000-000000000001'),
}))

import { createPosIntegration } from '@/infrastructure/supabase/repositories/pos-integration-repository'
import { createEats365Integration } from '../create-integration'
import { hashEats365Key, keyMatchesHash, keyFromAuthorization } from '../key'

describe('createEats365Integration', () => {
  it('returns the SID and a 256-bit key; stores only its hash', async () => {
    const { sid, key } = await createEats365Integration('rest-1')
    expect(sid).toBe('5d000000-0000-4000-8000-000000000001')
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    const stored = vi.mocked(createPosIntegration).mock.calls[0][0]
    expect(stored).toMatchObject({ restaurantId: 'rest-1', provider: 'eats365', status: 'active' })
    // EATS-002 plan step 1: plus last4 and when the key was set, for the dashboard.
    expect(stored.credentials).toEqual({
      key_sha256: hashEats365Key(key),
      key_last4: key.slice(-4),
      key_rotated_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    })
    expect(JSON.stringify(stored)).not.toContain(key)
  })

  it('two integrations never share a key', async () => {
    const a = await createEats365Integration('rest-1')
    const b = await createEats365Integration('rest-1')
    expect(a.key).not.toBe(b.key)
  })
})

describe('key helpers', () => {
  it('matches only the right key against a well-formed stored hash', () => {
    const hash = hashEats365Key('k1')
    expect(keyMatchesHash('k1', hash)).toBe(true)
    expect(keyMatchesHash('k2', hash)).toBe(false)
    for (const bad of [undefined, null, 42, '', 'abc', hash.toUpperCase().replace(/[0-9]/g, 'Z')]) {
      expect(keyMatchesHash('k1', bad)).toBe(false)
    }
  })

  it('Authorization: raw key, Bearer key (any case), or nothing', () => {
    expect(keyFromAuthorization('abc')).toBe('abc')
    expect(keyFromAuthorization('Bearer abc')).toBe('abc')
    expect(keyFromAuthorization('bearer   abc ')).toBe('abc')
    expect(keyFromAuthorization('Bearer ')).toBeNull()
    expect(keyFromAuthorization(null)).toBeNull()
  })
})
