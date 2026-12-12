// INBOX-003 W1a: the media job over fakes (no Kapso, no Gemini, no Supabase).
// AC-R3R5 (stream cap, sniff), AC-R4 (non-200 → failed after ≤3 attempts),
// AC-R8 (captured logger), AC-R10/AC-R11 (routing port exactly once).
import { describe, it, expect, vi } from 'vitest'
import { randomBytes, randomUUID } from 'node:crypto'
import { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import { inboxMediaPath } from '@/domain/inbox/inbox-media-ports'
import { runInboxMediaInline } from '@/infrastructure/queue/inbox-media-queue'
import { captureLog, fakeMediaObjects, fakeMediaRouting, fakeMediaRows, fakeMediaSource, mediaJob, mediaRow, type FakeSourceOptions } from '@/test-utils/fake-inbox-media'
import { fakeJpeg, fakeOgg, fakeSvg } from '@/test-utils/fake-media-bytes'
import { processInboxMedia, type ProcessInboxMediaDeps } from '../process-inbox-media'

const R = randomUUID()
const CAPTION = '呢個幾錢? CAPTION-SENTINEL'
const PHONE = '+99987654321'

function world(source: FakeSourceOptions, opts: { kind?: 'image' | 'audio'; keyring?: InboxKeyring | null; routed?: boolean } = {}) {
  const keyring = opts.keyring === undefined ? InboxKeyring.fromKeys(randomBytes(32)) : opts.keyring
  const id = randomUUID()
  const kind = opts.kind ?? 'image'
  const caption = keyring ? keyring.seal(CAPTION) : null
  const rows = fakeMediaRows([mediaRow({ restaurantId: R, id, phoneE164: PHONE, caption, routed: opts.routed ?? false, media: { kind, status: 'pending', mime: null, bytes: null } })])
  const objects = fakeMediaObjects()
  const src = fakeMediaSource(source)
  const routing = fakeMediaRouting()
  const logs = captureLog()
  const deps: ProcessInboxMediaDeps = { rows: rows.store, objects: objects.store, source: src.source, keyring: () => keyring, routing: routing.routing, log: logs.log }
  const job = mediaJob({ restaurantId: R, messageId: id, kind })
  return { deps, job, rows, objects, src, routing, logs, keyring, id, row: () => rows.rows.get(id)! }
}

const noSleep = async () => {}

describe('processInboxMedia: store', () => {
  it('stores a photo sealed under the inbox key, then routes once with the caption and the plaintext', async () => {
    const jpeg = fakeJpeg(50_000)
    const w = world({ bytes: jpeg, mimeType: 'image/jpeg' })
    expect(await processInboxMedia(w.deps, w.job, { final: false })).toBe('stored')
    const stored = w.objects.objects.get(inboxMediaPath(R, w.id))!
    expect(Buffer.from(stored).equals(jpeg)).toBe(false)
    expect(w.keyring!.openBytes({ bytes: stored, keyId: w.row().keyId! }).equals(jpeg)).toBe(true)
    expect(w.row().media).toMatchObject({ status: 'stored', mime: 'image/jpeg', bytes: jpeg.length })
    expect(w.routing.calls).toHaveLength(1)
    expect(w.routing.calls[0]).toMatchObject({ restaurantId: R, messageId: `wamid.${w.id}`, phone: PHONE, phoneNumberId: 'pn-test', caption: CAPTION, kind: 'image' })
    expect(Buffer.from(w.routing.calls[0].media!.bytes).equals(jpeg)).toBe(true)
  })

  it('a 16 MB voice note is stored (audio cap)', async () => {
    const ogg = fakeOgg(16 * 1024 * 1024)
    const w = world({ bytes: ogg, mimeType: 'audio/ogg' }, { kind: 'audio' })
    expect(await processInboxMedia(w.deps, w.job, { final: false })).toBe('stored')
    expect(w.row().media).toMatchObject({ status: 'stored', mime: 'audio/ogg', bytes: 16 * 1024 * 1024 })
  })

  it('an image of 5 MB + 1 with no announced size is aborted at the first byte past the cap: failed, routed on the caption', async () => {
    const big = fakeJpeg(5 * 1024 * 1024 + 1)
    const w = world({ bytes: big, fileSize: null, mimeType: 'image/jpeg' })
    expect(await processInboxMedia(w.deps, w.job, { final: false })).toBe('failed')
    expect(w.src.counters[0].cancelled).toBe(true)
    expect(w.row().media.status).toBe('failed')
    expect(w.objects.store.put).not.toHaveBeenCalled()
    expect(w.routing.calls).toHaveLength(1)
    expect(w.routing.calls[0]).toMatchObject({ caption: CAPTION, media: null })
  })

  it('a larger body with no announced size: the read stops mid-stream (bytes read < full body)', async () => {
    const big = fakeJpeg(8 * 1024 * 1024)
    const w = world({ bytes: big, fileSize: null, mimeType: 'image/jpeg' })
    expect(await processInboxMedia(w.deps, w.job, { final: false })).toBe('failed')
    expect(w.src.counters[0].pulled).toBeLessThan(big.length)
    expect(w.src.counters[0].pulled).toBeLessThanOrEqual(5 * 1024 * 1024 + 64 * 1024)
    expect(w.src.counters[0].cancelled).toBe(true)
  })

  it('an announced size over the cap is refused before any download', async () => {
    const w = world({ bytes: fakeJpeg(100), fileSize: 6 * 1024 * 1024 })
    expect(await processInboxMedia(w.deps, w.job, { final: false })).toBe('failed')
    expect(w.src.source.open).not.toHaveBeenCalled()
  })

  it('an SVG declared image/jpeg is not stored (R3)', async () => {
    const w = world({ bytes: fakeSvg(), mimeType: 'image/jpeg' })
    expect(await processInboxMedia(w.deps, w.job, { final: false })).toBe('failed')
    expect(w.objects.objects.size).toBe(0)
  })

  it('no inbox key: failed, nothing uploaded (never plaintext), routing still runs with no caption', async () => {
    const w = world({ bytes: fakeJpeg() }, { keyring: null })
    expect(await processInboxMedia(w.deps, w.job, { final: false })).toBe('failed')
    expect(w.objects.store.put).not.toHaveBeenCalled()
    expect(w.src.source.info).not.toHaveBeenCalled()
    expect(w.routing.calls[0]).toMatchObject({ caption: null, media: null })
  })
})

describe('processInboxMedia: retries and once-only routing (AC-R4, AC-R10, AC-R11)', () => {
  it('Kapso non-200: retried, failed after 3 attempts, routed exactly once', async () => {
    const w = world({ bytes: fakeJpeg(), statuses: [500] })
    await runInboxMediaInline((job, attempt) => processInboxMedia(w.deps, job, attempt), w.job, noSleep)
    expect(w.src.source.open).toHaveBeenCalledTimes(3)
    expect(w.row().media.status).toBe('failed')
    expect(w.routing.calls).toHaveLength(1)
    expect(w.routing.calls[0].media).toBeNull()
  })

  it('a transient failure then success: stored on attempt 2, routed once', async () => {
    const w = world({ bytes: fakeJpeg(), statuses: [502, 200] })
    await runInboxMediaInline((job, attempt) => processInboxMedia(w.deps, job, attempt), w.job, noSleep)
    expect(w.src.source.open).toHaveBeenCalledTimes(2)
    expect(w.row().media.status).toBe('stored')
    expect(w.routing.calls).toHaveLength(1)
  })

  it('a job retried after a successful route does not call the routing port again', async () => {
    const w = world({ bytes: fakeJpeg() })
    await processInboxMedia(w.deps, w.job, { final: false })
    expect(await processInboxMedia(w.deps, w.job, { final: false })).toBe('already_stored')
    await processInboxMedia(w.deps, w.job, { final: true })
    expect(w.routing.calls).toHaveLength(1)
    expect(w.src.source.open).toHaveBeenCalledTimes(1)
  })

  // INBOX-003 W1a-fix1 F4: a transient routing error is retried by the queue
  // (the claim released), and the routing still happens once in the end.
  it('a transient routing error on attempt 1 → the job rethrows, the claim is released, attempt 2 routes once', async () => {
    const w = world({ bytes: fakeJpeg() })
    vi.mocked(w.routing.routing.route).mockRejectedValueOnce(new Error('boom'))
    await expect(processInboxMedia(w.deps, w.job, { final: false })).rejects.toThrow('boom')
    expect(w.rows.store.releaseRouting).toHaveBeenCalledWith(R, w.id)
    expect(w.row().routed).toBe(false)
    expect(w.row().media.status).toBe('stored')
    expect(await processInboxMedia(w.deps, w.job, { final: false })).toBe('already_stored')
    expect(w.routing.routing.route).toHaveBeenCalledTimes(2)
    expect(w.routing.calls).toHaveLength(1)
    expect(w.row().routed).toBe(true)
    expect(w.src.source.open).toHaveBeenCalledTimes(1)
    expect(w.logs.lines.some((l) => l.event === 'inbox.media_route_failed' && l.data.outcome === 'retry')).toBe(true)
  })

  it('through the inline runner: a routing error then success → routed once, stored once', async () => {
    const w = world({ bytes: fakeJpeg() })
    vi.mocked(w.routing.routing.route).mockRejectedValueOnce(new Error('boom'))
    await runInboxMediaInline((job, attempt) => processInboxMedia(w.deps, job, attempt), w.job, noSleep)
    expect(w.routing.calls).toHaveLength(1)
    expect(w.src.source.open).toHaveBeenCalledTimes(1)
  })

  it('a routing error on the final attempt → logged, no throw, never routed again', async () => {
    const w = world({ bytes: fakeJpeg() })
    vi.mocked(w.routing.routing.route).mockRejectedValueOnce(new Error('boom'))
    expect(await processInboxMedia(w.deps, w.job, { final: true })).toBe('stored')
    expect(w.rows.store.releaseRouting).not.toHaveBeenCalled()
    expect(w.logs.lines.some((l) => l.event === 'inbox.media_route_failed' && l.data.outcome === 'gave_up')).toBe(true)
    await processInboxMedia(w.deps, w.job, { final: true })
    expect(w.routing.routing.route).toHaveBeenCalledTimes(1)
  })

  // F5: no download/decrypt for a message that is already routed.
  it('an already-routed stored row: no object read, no decrypt', async () => {
    const w = world({ bytes: fakeJpeg() })
    await processInboxMedia(w.deps, w.job, { final: false })
    const openBytes = vi.spyOn(w.keyring!, 'openBytes')
    vi.mocked(w.objects.store.get).mockClear()
    expect(await processInboxMedia(w.deps, w.job, { final: false })).toBe('already_stored')
    expect(w.objects.store.get).not.toHaveBeenCalled()
    expect(openBytes).not.toHaveBeenCalled()
  })

  // F1 backstop: the sweep's job for a row whose provider ref is lost.
  it('a job with no provider media id (ref lost) → failed without a download, routed once on the caption', async () => {
    const w = world({ bytes: fakeJpeg() })
    expect(await processInboxMedia(w.deps, { ...w.job, providerMediaId: null }, { final: false })).toBe('failed')
    expect(w.src.source.info).not.toHaveBeenCalled()
    expect(w.row().media.status).toBe('failed')
    expect(w.routing.calls).toHaveLength(1)
    expect(w.routing.calls[0]).toMatchObject({ caption: CAPTION, media: null })
    expect(w.logs.lines.at(-1)?.data).toMatchObject({ outcome: 'failed', reason: 'media_ref_lost' })
  })

  it('stored by an earlier attempt but not yet routed: the stored object is reopened for the port', async () => {
    const jpeg = fakeJpeg(3000)
    const w = world({ bytes: jpeg })
    vi.mocked(w.rows.store.claimRouting).mockResolvedValueOnce(false)
    await processInboxMedia(w.deps, w.job, { final: false })
    expect(w.routing.calls).toHaveLength(0)
    await processInboxMedia(w.deps, w.job, { final: false })
    expect(w.routing.calls).toHaveLength(1)
    expect(Buffer.from(w.routing.calls[0].media!.bytes).equals(jpeg)).toBe(true)
  })

  it("another restaurant's job never touches this row", async () => {
    const w = world({ bytes: fakeJpeg() })
    expect(await processInboxMedia(w.deps, { ...w.job, restaurantId: randomUUID() }, { final: true })).toBe('missing')
    expect(w.src.source.info).not.toHaveBeenCalled()
    expect(w.routing.calls).toHaveLength(0)
  })
})

describe('logs carry no diner data (AC-R8)', () => {
  it('download failure, size reject and sniff reject log ids, kind, bucket and outcome only', async () => {
    const runs = [
      world({ bytes: fakeJpeg(), statuses: [503] }),
      world({ bytes: fakeJpeg(5 * 1024 * 1024 + 10), fileSize: null }),
      world({ bytes: fakeSvg(), mimeType: 'image/jpeg' }),
    ]
    await runInboxMediaInline((job, attempt) => processInboxMedia(runs[0].deps, job, attempt), runs[0].job, noSleep)
    await processInboxMedia(runs[1].deps, runs[1].job, { final: false })
    await processInboxMedia(runs[2].deps, runs[2].job, { final: false })
    for (const w of runs) {
      const text = JSON.stringify(w.logs.lines)
      expect(w.logs.lines.length).toBeGreaterThan(0)
      const bytes = fakeSvg()
      for (const banned of [
        w.job.providerMediaId,
        CAPTION,
        'CAPTION-SENTINEL',
        PHONE,
        PHONE.slice(1),
        inboxMediaPath(R, w.id),
        bytes.toString('base64'),
        bytes.toString('utf8').slice(0, 20),
      ]) {
        expect(text).not.toContain(banned)
      }
      const keys = new Set(w.logs.lines.flatMap((l) => Object.keys(l.data)))
      for (const key of keys) expect(['restaurantId', 'messageId', 'kind', 'outcome', 'reason', 'sizeBucket', 'error']).toContain(key)
    }
    expect(runs.map((w) => w.logs.lines.at(-1)?.data.reason)).toEqual(['http_503', 'too_large', 'unknown_type'])
  })
})
