import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  findMember: vi.fn(),
  readStreams: vi.fn(),
}))

vi.mock('@/infrastructure/supabase/guards/tenant-guard')
vi.mock('@/application/member-history/member-history-deps', () => ({
  memberHistoryDeps: () => ({ reader: { findMember: h.findMember, readStreams: h.readStreams } }),
}))

import { getTenantContext } from '@/infrastructure/supabase/guards/tenant-guard'
import { AuthError } from '@/infrastructure/supabase/guards/auth-guard'
import { GET } from '../route'

const RESTAURANT_ID = '00000000-0000-4000-a000-000000000001'
const MEMBER_ID = '22222222-2222-4222-8222-222222222222'
const EVENT_ID = '33333333-3333-4333-8333-333333333333'
const CURSOR = `2026-12-12T03:04:05.000001Z|event|${EVENT_ID}`

function get(query = '', id = MEMBER_ID) {
  const req = new NextRequest(`http://localhost/api/dashboard/members/${id}/history${query}`)
  return GET(req, { params: Promise.resolve({ id }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getTenantContext).mockResolvedValue({ userId: 'u-1', restaurantId: RESTAURANT_ID, role: 'staff', tenantStatus: 'active' })
  h.findMember.mockResolvedValue({ id: MEMBER_ID, phone: '+85291234567' })
  h.readStreams.mockResolvedValue([
    [{ kind: 'event', id: EVENT_ID, at: '2026-12-12T03:04:05.000001Z', eventType: 'join', detail: {} }],
  ])
})

describe('GET /api/dashboard/members/[id]/history', () => {
  it('answers the first page, scoped by the caller tenant', async () => {
    const r = await get()
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({
      items: [{ kind: 'event', id: EVENT_ID, at: '2026-12-12T03:04:05.000001Z', eventType: 'join', detail: {} }],
      nextCursor: null,
    })
    expect(h.findMember).toHaveBeenCalledWith(MEMBER_ID, RESTAURANT_ID)
    expect(h.readStreams).toHaveBeenCalledWith({
      restaurantId: RESTAURANT_ID,
      member: { id: MEMBER_ID, phone: '+85291234567' },
      cursor: null,
      take: 51,
    })
  })

  it('404s a member of another restaurant and runs no source query', async () => {
    h.findMember.mockResolvedValue(null)
    const r = await get()
    expect(r.status).toBe(404)
    expect(h.readStreams).not.toHaveBeenCalled()
  })

  it('404s a non-uuid id without any query', async () => {
    const r = await get('', 'not-a-uuid')
    expect(r.status).toBe(404)
    expect(h.findMember).not.toHaveBeenCalled()
    expect(h.readStreams).not.toHaveBeenCalled()
  })

  it.each([
    [401, 'Unauthorized'],
    [403, 'No tenant selected'],
  ])('answers %i from the tenant guard as the members route does', async (status, message) => {
    vi.mocked(getTenantContext).mockRejectedValueOnce(new AuthError(message, status))
    const r = await get()
    expect(r.status).toBe(status)
    expect(await r.json()).toEqual({ error: message })
    expect(h.findMember).not.toHaveBeenCalled()
  })

  it.each([['?before=garbage'], ['?before='], [`?before=${encodeURIComponent(CURSOR.replace('event', 'nope'))}`]])(
    '400s a bad cursor %s before any query',
    async (q) => {
      const r = await get(q)
      expect(r.status).toBe(400)
      expect(h.findMember).not.toHaveBeenCalled()
      expect(h.readStreams).not.toHaveBeenCalled()
    }
  )

  it.each([['?limit=abc'], ['?limit=0'], ['?limit=-5'], ['?limit=2.5']])('400s a bad limit %s', async (q) => {
    const r = await get(q)
    expect(r.status).toBe(400)
    expect(h.findMember).not.toHaveBeenCalled()
  })

  it('passes a valid cursor through and caps the limit at 100', async () => {
    const r = await get(`?before=${encodeURIComponent(CURSOR)}&limit=500`)
    expect(r.status).toBe(200)
    expect(h.readStreams).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: { at: '2026-12-12T03:04:05.000001Z', kind: 'event', id: EVENT_ID }, take: 101 })
    )
  })

  it('answers 500 without internals when a source read fails', async () => {
    h.readStreams.mockRejectedValue(new Error('readHistoryStream(events): 57014'))
    const r = await get()
    expect(r.status).toBe(500)
    expect(await r.json()).toEqual({ error: 'Failed to load member history' })
  })
})
