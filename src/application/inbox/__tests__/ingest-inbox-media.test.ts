// INBOX-003 D2 (AC-R4, R8): a pilot photo / voice note is stored with its
// caption as the sealed body and media 'pending', and handed to the media job
// with its provider media id; a hostile payload URL is never fetched; a
// duplicate delivery enqueues nothing.
import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi, afterEach } from 'vitest'
import { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import type { InboxMediaHandoffRows, InboxMediaJob, StalePendingMedia } from '@/domain/inbox/inbox-media-ports'
import { inboxMediaJobId } from '@/infrastructure/queue/inbox-media-queue'
import { sweepStalePendingMedia, STALE_PENDING_MIN_AGE_MS } from '../sweep-stale-media'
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

  it('the handed-off job is recorded on the row: the provider media id sealed (never plaintext), queued', async () => {
    const d = deps()
    const rows = handoffRows()
    await ingestInboxWebhook(v2({ type: 'image', image: { id: 'kapso-m-5' } }), R, vi.fn(), { ...d, mediaRows: rows.rows })
    expect(rows.handoffs).toHaveLength(1)
    const [h] = rows.handoffs
    expect(h).toMatchObject({ restaurantId: R, messageId: 'row-1', queued: true })
    expect(JSON.stringify(h)).not.toContain('kapso-m-5')
    expect(keyring.open(h.ref!)).toBe('kapso-m-5')
    expect(rows.rows.claimRouting).not.toHaveBeenCalled()
  })

  it('text keeps today: no job, no media ids', async () => {
    const d = deps()
    const result = await ingestInboxWebhook(v2({ type: 'text', text: { body: 'hi' } }), R, vi.fn(), d)
    expect(result.mediaMessageIds).toEqual([])
    expect(d.jobs).toHaveLength(0)
    expect(d.rows[0].mediaKind).toBeNull()
  })
})

/** The webhook side of the media rows: handoff records, the queued marker and the routing claim. */
function handoffRows(opts: { queued?: boolean; claim?: boolean } = {}) {
  const handoffs: Array<{ restaurantId: string; messageId: string; ref: { ciphertext: string; keyId: string } | null; queued: boolean }> = []
  const rows: InboxMediaHandoffRows = {
    recordHandoff: vi.fn(async (restaurantId, messageId, h) => void handoffs.push({ restaurantId, messageId, ...h })),
    wasQueued: vi.fn(async () => opts.queued ?? false),
    claimRouting: vi.fn(async () => opts.claim ?? true),
  }
  return { rows, handoffs }
}

const image = (id = 'kapso-f1', caption: string | null = 'F1-CAPTION') => v2({ type: 'image', image: { id, mime_type: 'image/jpeg', ...(caption ? { caption } : {}) } })

// INBOX-003 W1a-fix1 F1: only a media message whose job was handed off is left
// to the job; every other one falls back to the webhook's routing, with the
// routing claim taken so the stale-pending sweep's job never routes it again.
describe('F1: deferred only when the job was handed off', () => {
  it('enqueue throws → not deferred; the routing is claimed for the webhook; the caption goes to the fallback', async () => {
    const d = deps()
    d.enqueueMedia = vi.fn(async () => { throw new Error('redis down') })
    const rows = handoffRows()
    const log = vi.fn()
    const result = await ingestInboxWebhook(image(), R, log, { ...d, mediaRows: rows.rows })
    expect(result.mediaMessageIds).toEqual([])
    expect(result.mediaFallback.get('wamid.media-1')).toEqual({ kind: 'image', caption: 'F1-CAPTION' })
    expect(rows.rows.claimRouting).toHaveBeenCalledWith(R, 'row-1')
    expect(rows.handoffs[0]).toMatchObject({ queued: false })
    expect(log).toHaveBeenCalledWith('error', 'inbox.media_enqueue_failed', expect.objectContaining({ messageId: 'row-1' }))
  })

  it('phoneNumberId null → not deferred, and a log line with ids only (R8)', async () => {
    const d = { ...deps(), phoneNumberId: null }
    const log = vi.fn()
    const result = await ingestInboxWebhook(image('kapso-f1-pn'), R, log, { ...d, mediaRows: handoffRows().rows })
    expect(result.mediaMessageIds).toEqual([])
    expect(d.jobs).toHaveLength(0)
    expect(log).toHaveBeenCalledWith('warn', 'inbox.media_no_phone_number_id', { restaurantId: R, messageId: 'row-1', kind: 'image' })
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/kapso-f1-pn|F1-CAPTION|99912345678/)
  })

  it('recordInbound throws → no row, not deferred, the caption still reaches the fallback', async () => {
    const d = deps()
    d.recordInbound = vi.fn(async () => { throw new Error('inbox.record_inbound failed: 57014') })
    const result = await ingestInboxWebhook(image(), R, vi.fn(), { ...d, mediaRows: handoffRows().rows })
    expect(result.mediaMessageIds).toEqual([])
    expect(result.mediaFallback.get('wamid.media-1')).toEqual({ kind: 'image', caption: 'F1-CAPTION' })
    expect(d.jobs).toHaveLength(0)
  })

  it('a sender that is not E.164 → no row, not deferred', async () => {
    const d = deps()
    const body = image()
    body.message.from = 'not-a-phone'
    const result = await ingestInboxWebhook(body, R, vi.fn(), { ...d, mediaRows: handoffRows().rows })
    expect(d.rows).toHaveLength(0)
    expect(result.mediaMessageIds).toEqual([])
    expect(result.mediaFallback.has('wamid.media-1')).toBe(true)
  })

  it('a Kapso retry (duplicate) of a message that HAS a job stays deferred and enqueues nothing', async () => {
    const d = deps(true)
    const rows = handoffRows({ queued: true })
    const result = await ingestInboxWebhook(image(), R, vi.fn(), { ...d, mediaRows: rows.rows })
    expect(result.mediaMessageIds).toEqual(['wamid.media-1'])
    expect(d.jobs).toHaveLength(0)
    expect(rows.rows.claimRouting).not.toHaveBeenCalled()
  })

  it('a duplicate whose first delivery never handed off a job → the webhook claims and routes it', async () => {
    const d = deps(true)
    const result = await ingestInboxWebhook(image(), R, vi.fn(), { ...d, mediaRows: handoffRows({ queued: false, claim: true }).rows })
    expect(result.mediaMessageIds).toEqual([])
  })

  it('no job and the claim is already taken (routed before) → deferred, never a second route', async () => {
    const d = deps()
    d.enqueueMedia = vi.fn(async () => { throw new Error('redis down') })
    const result = await ingestInboxWebhook(image(), R, vi.fn(), { ...d, mediaRows: handoffRows({ claim: false }).rows })
    expect(result.mediaMessageIds).toEqual(['wamid.media-1'])
  })

  it('the ingest log line carries counts, never the fallback captions', async () => {
    const d = deps()
    d.enqueueMedia = vi.fn(async () => { throw new Error('redis down') })
    const log = vi.fn()
    await ingestInboxWebhook(image(), R, log, { ...d, mediaRows: handoffRows().rows })
    expect(JSON.stringify(log.mock.calls)).not.toContain('F1-CAPTION')
  })
})

// F1 backstop: a pending row whose job never ran is handed to the queue again
// under the SAME job id (the queue dedupes a job that still exists).
describe('F1 backstop: the stale-pending sweep', () => {
  const NOW = new Date('2026-12-12T12:00:00Z')
  const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString()
  const stale = (patch: Partial<StalePendingMedia> = {}): StalePendingMedia => ({
    restaurantId: R, messageId: 'row-1', kind: 'image', ref: keyring.seal('kapso-lost-1'), phoneNumberId: 'pn-1', createdAt: minutesAgo(11), ...patch,
  })

  function sweepDeps(rows: StalePendingMedia[], opts: { requeue?: (job: InboxMediaJob) => Promise<void> } = {}) {
    const jobs: InboxMediaJob[] = []
    const log = vi.fn()
    const listStalePending = vi.fn(async () => rows)
    return {
      jobs,
      log,
      listStalePending,
      deps: {
        stale: { listStalePending },
        keyring: () => keyring,
        requeue: opts.requeue ?? vi.fn(async (job: InboxMediaJob) => void jobs.push(job)),
        now: () => NOW,
        log,
      },
    }
  }

  it('re-enqueues a 10+ min pending row under the job id the webhook used, with its provider media id opened', async () => {
    const s = sweepDeps([stale()])
    const report = await sweepStalePendingMedia(s.deps)
    expect(s.listStalePending).toHaveBeenCalledWith(STALE_PENDING_MIN_AGE_MS, expect.any(Number))
    expect(STALE_PENDING_MIN_AGE_MS).toBe(10 * 60 * 1000)
    const webhookJob: InboxMediaJob = { restaurantId: R, messageId: 'row-1', providerMediaId: 'kapso-lost-1', phoneNumberId: 'pn-1', kind: 'image' }
    expect(s.jobs).toEqual([webhookJob])
    expect(inboxMediaJobId(s.jobs[0])).toBe(inboxMediaJobId(webhookJob))
    expect(report).toMatchObject({ found: 1, requeued: 1 })
  })

  it('a ref older than 24 h, or one that will not open, is dropped: the job fails the media and routes the caption', async () => {
    const s = sweepDeps([stale({ createdAt: minutesAgo(25 * 60) }), stale({ messageId: 'row-2', ref: { ciphertext: 'AAAA', keyId: 'gone' } }), stale({ messageId: 'row-3', ref: null })])
    await sweepStalePendingMedia(s.deps)
    expect(s.jobs.map((j) => j.providerMediaId)).toEqual([null, null, null])
  })

  it('a restaurant with no sending number is skipped and counted; one failed requeue does not stop the rest', async () => {
    let calls = 0
    const s = sweepDeps([stale({ phoneNumberId: null }), stale({ messageId: 'row-2' }), stale({ messageId: 'row-3' })], {
      requeue: vi.fn(async () => { calls += 1; if (calls === 1) throw new Error('redis down') }),
    })
    const report = await sweepStalePendingMedia(s.deps)
    expect(report).toMatchObject({ found: 3, requeued: 1, skipped: 1, failed: 1 })
    expect(JSON.stringify(s.log.mock.calls)).not.toContain('kapso-lost-1')
    expect(s.log).toHaveBeenCalledWith('info', 'inbox.media_swept', { found: 3, requeued: 1, skipped: 1, failed: 1, refLost: 0 })
  })
})
