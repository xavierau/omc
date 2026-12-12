import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/infrastructure/supabase/repositories/inbox-message-repository', () => ({
  runInboxPrune: vi.fn(async () => ({ bodiesPurged: 3, conversationsDeleted: 1, waMessagesPurged: 7, mediaPurged: 2 })),
}))
// INBOX-003 D7: the media steps run against fakes here (nothing due, no objects); prune-inbox tests cover them.
vi.mock('@/infrastructure/supabase/repositories/inbox-media-repository', () => ({
  inboxMediaRetention: { dueForPurge: vi.fn(async () => []), storedIds: vi.fn(async () => new Set()) },
}))
vi.mock('@/infrastructure/supabase/storage/inbox-media-store', () => ({
  inboxMediaObjects: { remove: vi.fn(async () => 0) },
  inboxMediaLister: { listFolders: vi.fn(async () => []), listObjects: vi.fn(async () => []) },
}))

import { GET, POST } from '../route'
import { runInboxPrune } from '@/infrastructure/supabase/repositories/inbox-message-repository'

// INBOX-001 AC-R12 (route auth): the sweep runs only with the cron secret.
const SECRET = `test-${Math.random().toString(36).slice(2)}`
const req = (auth?: string) =>
  new NextRequest('http://localhost/api/cron/inbox-prune', { method: 'POST', headers: auth ? { authorization: auth } : {} })

describe('/api/cron/inbox-prune', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', SECRET)
    vi.mocked(runInboxPrune).mockClear()
  })
  afterEach(() => vi.unstubAllEnvs())

  it('missing or wrong secret → 401 and no sweep', async () => {
    expect((await POST(req())).status).toBe(401)
    expect((await POST(req('Bearer wrong'))).status).toBe(401)
    expect(runInboxPrune).not.toHaveBeenCalled()
  })

  it('an unset CRON_SECRET admits no one', async () => {
    vi.stubEnv('CRON_SECRET', '')
    expect((await GET(req('Bearer '))).status).toBe(401)
  })

  it('the right secret runs the sweep with the policy periods and returns its counts', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const res = await POST(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ bodiesPurged: 3, conversationsDeleted: 1, waMessagesPurged: 7, mediaPurged: 2, mediaObjectsDeleted: 0, orphansDeleted: 0 })
    expect(runInboxPrune).toHaveBeenCalledWith(90, 12)
  })

  it('a failing sweep → 500 without details', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(runInboxPrune).mockRejectedValueOnce(new Error('inbox.prune failed: 57014'))
    const res = await POST(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Failed to prune the inbox' })
  })
})
