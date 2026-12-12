// INBOX-003 AC-R4 / AC-R10 at the webhook: for a pilot restaurant a photo is
// stored, handed to the media job and NOT dispatched by the webhook, and the
// webhook answers before a fake 5 s download completes (no Redis: the job is
// deferred past the response, never awaited).
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest'
import { NextRequest } from 'next/server'

const { started, finished, recordInbound } = vi.hoisted(() => ({
  started: vi.fn(),
  finished: vi.fn(),
  recordInbound: vi.fn(),
}))

vi.mock('../resolve-tenant', () => ({ resolveRestaurant: vi.fn(async () => 'rest-pilot'), extractPhoneNumberId: vi.fn(() => 'pn-1') }))
vi.mock('../handlers', () => ({ routeMessage: vi.fn(async () => undefined) }))
vi.mock('../template-status-handlers', () => ({ routeTemplateStatusEvent: vi.fn(async () => undefined) }))
vi.mock('@/infrastructure/supabase/idempotency', () => ({ tryMarkProcessed: vi.fn(async () => 'claimed') }))
vi.mock('@/application/inbox/inbox-deps', async () => {
  const { inboxCipherFrom } = await import('@/application/inbox/inbox-cipher')
  return {
    isInboxEnabled: vi.fn(async () => true),
    ingestInboxDeps: () => ({
      cipher: () => inboxCipherFrom(null),
      recordInbound,
      applyStatuses: vi.fn(async () => 0),
      now: () => new Date(),
    }),
  }
})
vi.mock('../inbox-media-handlers', () => ({
  inboxMediaProcessor: () => async () => {
    started()
    await new Promise((r) => setTimeout(r, 5_000))
    finished()
  },
}))

import { routeMessage } from '../handlers'

const ORIGINAL = { secret: process.env.KAPSO_WEBHOOK_SECRET, redis: process.env.REDIS_URL }
let POST: typeof import('../route').POST

beforeAll(async () => {
  delete process.env.KAPSO_WEBHOOK_SECRET
  delete process.env.REDIS_URL
  ;({ POST } = await import('../route'))
}, 60_000)

afterAll(() => {
  if (ORIGINAL.secret !== undefined) process.env.KAPSO_WEBHOOK_SECRET = ORIGINAL.secret
  if (ORIGINAL.redis !== undefined) process.env.REDIS_URL = ORIGINAL.redis
})

beforeEach(() => {
  vi.clearAllMocks()
  recordInbound.mockResolvedValue({ conversationId: 'c1', messageId: 'row-1', duplicate: false, handoverActive: false })
})

function photoPost() {
  const body = {
    message: { id: 'wamid.photo-1', from: '99912345678', timestamp: '1765267200', type: 'image', image: { id: 'kapso-media-1', mime_type: 'image/jpeg', link: 'http://169.254.169.254/' }, kapso: { direction: 'inbound' } },
    conversation: { phone_number_id: 'pn-1' },
  }
  return new NextRequest('http://localhost/api/webhooks/whatsapp', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
}

describe('webhook POST with a pilot photo', () => {
  it('answers 200 before the 5 s download finishes; the job started, the message is left to it', async () => {
    const t0 = Date.now()
    const res = await POST(photoPost())
    const elapsed = Date.now() - t0
    expect(res.status).toBe(200)
    expect(elapsed).toBeLessThan(2_000)
    await new Promise((r) => setTimeout(r, 20))
    expect(started).toHaveBeenCalledTimes(1)
    expect(finished).not.toHaveBeenCalled()
    expect(recordInbound).toHaveBeenCalledWith(expect.objectContaining({ providerMessageId: 'wamid.photo-1', mediaKind: 'image' }))
    const options = vi.mocked(routeMessage).mock.calls[0][3]
    expect(options).toMatchObject({ inboxOn: true })
    expect([...(options?.mediaDeferred ?? [])]).toEqual(['wamid.photo-1'])
  })
})
