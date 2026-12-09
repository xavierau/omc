// EATS-005 AC-3 (threat R3): the stamp reward reconcile route is Bearer CRON_SECRET only, as
// /api/cron/booking-reminders; an unset secret admits no one. With it, one reconcile run whose
// counts are the body; a failed run is a 500 that names the step, without internals.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/application/reconcile-stamp-rewards', () => ({
  reconcileStampRewards: vi.fn(),
  stampRewardDeps: vi.fn(() => ({ marker: 'deps' })),
}))

import { reconcileStampRewards } from '@/application/reconcile-stamp-rewards'
import { GET, POST } from '../route'

const SECRET = 'test-cron-secret'
const req = (auth: string | null) =>
  new NextRequest('http://localhost/api/cron/stamp-rewards', { headers: auth ? { authorization: auth } : {} })
const counts = { stampRewardsIssued: 2, stampRewardsAlreadyIssued: 1, stampRewardsFailed: 1, stampRewardsErrored: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('CRON_SECRET', SECRET)
  vi.mocked(reconcileStampRewards).mockResolvedValue(counts)
})
afterEach(() => vi.unstubAllEnvs())

describe('/api/cron/stamp-rewards', () => {
  it.each([null, 'Bearer wrong', `Basic ${SECRET}`, SECRET])('401 for authorization %s, nothing minted', async (auth) => {
    expect((await GET(req(auth))).status).toBe(401)
    expect((await POST(req(auth))).status).toBe(401)
    expect(reconcileStampRewards).not.toHaveBeenCalled()
  })

  it('401 when CRON_SECRET is unset, even for "Bearer undefined"', async () => {
    vi.stubEnv('CRON_SECRET', '')
    expect((await GET(req('Bearer undefined'))).status).toBe(401)
    expect((await GET(req('Bearer '))).status).toBe(401)
    expect(reconcileStampRewards).not.toHaveBeenCalled()
  })

  it.each([['GET', GET], ['POST', POST]] as const)('%s with the bearer runs one reconcile and returns its counts', async (_m, handler) => {
    const res = await handler(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(counts)
    expect(reconcileStampRewards).toHaveBeenCalledTimes(1)
    expect(reconcileStampRewards).toHaveBeenCalledWith({ marker: 'deps' })
  })

  it('a failed run -> 500 naming the step, no internals', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(reconcileStampRewards).mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.1:5432'))
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body).toEqual({ error: 'Failed to reconcile stamp card rewards' })
    expect(JSON.stringify(error.mock.calls)).not.toContain('10.0.0.1')
    error.mockRestore()
  })
})
