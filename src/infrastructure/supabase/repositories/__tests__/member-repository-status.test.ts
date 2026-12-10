import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../client', () => ({
  createServerSupabaseClient: vi.fn(),
}))

import { createServerSupabaseClient } from '../../client'
import { findMemberStatus, reactivateMember } from '../member-repository'

const R = 'rest-uuid'

// A PostgREST builder stub: every filter returns the same chain; awaiting the
// chain (or calling maybeSingle) yields `result`.
function chain(result: unknown) {
  const c: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const k of ['from', 'select', 'update', 'eq']) c[k] = vi.fn(() => c)
  c.maybeSingle = vi.fn().mockResolvedValue(result)
  ;(c as Record<string, unknown>).then = (f: (v: unknown) => unknown) => Promise.resolve(result).then(f)
  vi.mocked(createServerSupabaseClient).mockReturnValue(c as never)
  return c
}

describe('findMemberStatus (WAQ-015)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('reads members.status scoped by id AND restaurant', async () => {
    const c = chain({ data: { status: 'unsubscribed' }, error: null })

    expect(await findMemberStatus(R, 'm-1')).toBe('unsubscribed')
    expect(c.from).toHaveBeenCalledWith('members')
    expect(c.eq).toHaveBeenCalledWith('id', 'm-1')
    expect(c.eq).toHaveBeenCalledWith('restaurant_id', R)
  })

  it('returns null when no row', async () => {
    chain({ data: null, error: null })
    expect(await findMemberStatus(R, 'm-x')).toBeNull()
  })

  it('throws on a DB error (never reads an outage as "no member")', async () => {
    chain({ data: null, error: { message: 'down', code: '08006' } })
    await expect(findMemberStatus(R, 'm-1')).rejects.toThrow(/findMemberStatus/)
  })
})

describe('reactivateMember (WAQ-015)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('guarded transition: sets active only where status is unsubscribed, tenant-scoped', async () => {
    const c = chain({ count: 1, error: null })

    expect(await reactivateMember(R, 'm-1')).toBe(true)
    expect(c.update).toHaveBeenCalledWith({ status: 'active' }, { count: 'exact' })
    expect(c.eq).toHaveBeenCalledWith('id', 'm-1')
    expect(c.eq).toHaveBeenCalledWith('restaurant_id', R)
    expect(c.eq).toHaveBeenCalledWith('status', 'unsubscribed')
  })

  it('returns false when nothing changed (already active)', async () => {
    chain({ count: 0, error: null })
    expect(await reactivateMember(R, 'm-1')).toBe(false)
  })

  it('throws on a DB error', async () => {
    chain({ count: null, error: { message: 'down' } })
    await expect(reactivateMember(R, 'm-1')).rejects.toThrow(/reactivateMember/)
  })
})
