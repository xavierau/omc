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
  inboxMediaLister: { listFolders: vi.fn(async () => ({ items: [], listed: 0 })), listObjects: vi.fn(async () => ({ items: [], listed: 0 })) },
}))

// W1a-fix1 F1: the stale-pending sweep after the prune (its own tests: ingest-inbox-media.test.ts).
const { sweep } = vi.hoisted(() => ({ sweep: vi.fn(async () => ({ found: 1, requeued: 1, skipped: 0, failed: 0, refLost: 0 })) }))
vi.mock('@/app/api/webhooks/whatsapp/inbox-media-enqueue', () => ({ staleMediaSweeper: () => sweep }))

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
    expect(await res.json()).toEqual({ bodiesPurged: 3, conversationsDeleted: 1, waMessagesPurged: 7, mediaPurged: 2, mediaObjectsDeleted: 0, orphansDeleted: 0, staleMediaRequeued: 1 })
    expect(runInboxPrune).toHaveBeenCalledWith(90, 12)
  })

  it('a failing stale-media sweep is logged and never fails the prune', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    sweep.mockRejectedValueOnce(new Error('inbox.media_stale failed: 57014'))
    const res = await POST(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect((await res.json()).staleMediaRequeued).toBe(0)
    expect(err.mock.calls.flat().join(' ')).toContain('inbox.media_sweep_failed')
  })

  it('a failing sweep → 500 without details', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(runInboxPrune).mockRejectedValueOnce(new Error('inbox.prune failed: 57014'))
    const res = await POST(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Failed to prune the inbox' })
  })
})
