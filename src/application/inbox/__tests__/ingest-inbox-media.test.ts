// INBOX-003 D2 (AC-R4, R8): a pilot photo / voice note is stored with its
// caption as the sealed body and media 'pending', and handed to the media job
// with its provider media id; a hostile payload URL is never fetched; a
// duplicate delivery enqueues nothing.
import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import type { InboxMediaJob } from '@/domain/inbox/inbox-media-ports'
import type { InboundRecordInput } from '@/domain/ports/inbox'
import { ingestInboxWebhook, type IngestInboxDeps } from '../ingest-inbox-webhook'
import { inboxCipherFrom } from '../inbox-cipher'

const R = 'rest-pilot'
const keyring = InboxKeyring.fromKeys(randomBytes(32))
const HOSTILE = 'http://169.254.169.254/latest/meta-data'

function v2(message: Record<string, unknown>) {
  return {
    message: { id: 'wamid.media-1', from: '99912345678', timestamp: '1765267200', ...message, kapso: { direction: 'inbound', media_url: HOSTILE } },
    conversation: { phone_number_id: 'pn-1', contact_name: 'Zoë Ñandú' },
  }
}

function deps(duplicate = false): IngestInboxDeps & { rows: InboundRecordInput[]; jobs: InboxMediaJob[] } {
  const rows: InboundRecordInput[] = []
  const jobs: InboxMediaJob[] = []
  return {
    rows,
    jobs,
    cipher: () => inboxCipherFrom(keyring),
    recordInbound: vi.fn(async (input: InboundRecordInput) => {
      rows.push(input)
      return { conversationId: 'c1', messageId: 'row-1', duplicate, handoverActive: false }
    }),
    applyStatuses: vi.fn(async () => 0),
    now: () => new Date('2026-12-12T08:00:00Z'),
    enqueueMedia: vi.fn(async (job: InboxMediaJob) => void jobs.push(job)),
    phoneNumberId: 'pn-1',
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('ingestInboxWebhook with media (D2)', () => {
  it('a photo: caption sealed as the body, media kind recorded, one job with the provider media id', async () => {
    const d = deps()
    const result = await ingestInboxWebhook(v2({ type: 'image', image: { id: 'kapso-m-1', mime_type: 'image/jpeg', caption: '呢個幾錢?', link: HOSTILE } }), R, vi.fn(), d)
    expect(result.mediaMessageIds).toEqual(['wamid.media-1'])
    expect(d.rows[0]).toMatchObject({ messageType: 'image', mediaKind: 'image' })
    expect(keyring.open(d.rows[0].body!)).toBe('呢個幾錢?')
    expect(d.jobs).toEqual([{ restaurantId: R, messageId: 'row-1', providerMediaId: 'kapso-m-1', phoneNumberId: 'pn-1', kind: 'image' }])
  })

  it('a voice note: no caption → no body; kind audio', async () => {
    const d = deps()
    await ingestInboxWebhook(v2({ type: 'audio', audio: { id: 'kapso-a-1', mime_type: 'audio/ogg; codecs=opus', voice: true } }), R, vi.fn(), d)
    expect(d.rows[0]).toMatchObject({ messageType: 'audio', mediaKind: 'audio', body: null })
    expect(d.jobs[0]).toMatchObject({ kind: 'audio', providerMediaId: 'kapso-a-1' })
  })

  it('a hostile image.link / kapso.media_url is never fetched', async () => {
    const fetchSpy = vi.fn(async () => new Response('x'))
    vi.stubGlobal('fetch', fetchSpy)
    const d = deps()
    await ingestInboxWebhook(v2({ type: 'image', image: { id: 'kapso-m-2', link: HOSTILE, url: HOSTILE } }), R, vi.fn(), d)
    expect(fetchSpy).toHaveBeenCalledTimes(0)
    expect(JSON.stringify(d.jobs)).not.toContain('169.254')
  })

  it('a duplicate delivery stores nothing new and enqueues nothing (one stored object)', async () => {
    const d = deps(true)
    const result = await ingestInboxWebhook(v2({ type: 'image', image: { id: 'kapso-m-3' } }), R, vi.fn(), d)
    expect(result.duplicates).toBe(1)
    expect(d.jobs).toHaveLength(0)
    expect(result.mediaMessageIds).toEqual(['wamid.media-1'])
  })

  it('an enqueue failure is logged without the media id and the row still counts as stored', async () => {
    const d = deps()
    d.enqueueMedia = vi.fn(async () => { throw new Error('redis down') })
    const log = vi.fn()
    const result = await ingestInboxWebhook(v2({ type: 'image', image: { id: 'kapso-m-4', caption: 'CAPTION-SENTINEL' } }), R, log, d)
    expect(result.stored).toBe(1)
    expect(log).toHaveBeenCalledWith('error', 'inbox.media_enqueue_failed', expect.objectContaining({ messageId: 'row-1', kind: 'image' }))
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/kapso-m-4|CAPTION-SENTINEL|99912345678/)
  })

  it('text keeps today: no job, no media ids', async () => {
    const d = deps()
    const result = await ingestInboxWebhook(v2({ type: 'text', text: { body: 'hi' } }), R, vi.fn(), d)
    expect(result.mediaMessageIds).toEqual([])
    expect(d.jobs).toHaveLength(0)
    expect(d.rows[0].mediaKind).toBeNull()
  })
})
