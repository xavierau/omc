import { checkMedia, MEDIA_SIZE_CAPS, type AllowedMediaMime, type MediaRejection } from '@/domain/inbox/media-type-policy'
import type { DownloadableMediaJob, InboxMediaSource } from '@/domain/inbox/inbox-media-ports'

/**
 * INBOX-003 D3 steps 1–3 (threat R3, R4, R5): fetch one media object by its
 * provider id, never by a URL from the payload.
 *
 *   1. metadata (`media.get`): an announced size over the cap is refused
 *      before any byte is downloaded;
 *   2. the raw response (`as: 'response'`): the SDK does not check the
 *      status, so a non-2xx is checked here; the body is streamed and the
 *      read is cancelled the moment it passes the cap;
 *   3. magic-number sniff + allow-list + family match (media-type-policy).
 *
 * A refusal (`rejected`) is final; a provider or network failure throws
 * MediaTransientError so the job can retry it.
 */
export class MediaTransientError extends Error {
  constructor(readonly reason: string) {
    super(`inbox.media_download ${reason}`)
    this.name = 'MediaTransientError'
  }
}

export type DownloadOutcome =
  | { kind: 'ok'; mime: AllowedMediaMime; bytes: Buffer }
  | { kind: 'rejected'; reason: MediaRejection | 'too_large'; sizeHint: number | null }

async function readCapped(response: Response, cap: number): Promise<Buffer | null> {
  if (!response.body) return Buffer.from(await response.arrayBuffer())
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > cap) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks, total)
}

async function infoOf(source: InboxMediaSource, job: DownloadableMediaJob) {
  try {
    return await source.info(job.providerMediaId, job.phoneNumberId)
  } catch {
    throw new MediaTransientError('metadata_failed')
  }
}

async function bodyOf(source: InboxMediaSource, job: DownloadableMediaJob, cap: number): Promise<Buffer | null> {
  let response: Response
  try {
    response = await source.open(job.providerMediaId, job.phoneNumberId)
  } catch {
    throw new MediaTransientError('fetch_failed')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new MediaTransientError(`http_${response.status}`)
  }
  try {
    return await readCapped(response, cap)
  } catch {
    throw new MediaTransientError('stream_failed')
  }
}

export async function downloadInboxMedia(source: InboxMediaSource, job: DownloadableMediaJob): Promise<DownloadOutcome> {
  const cap = MEDIA_SIZE_CAPS[job.kind]
  const info = await infoOf(source, job)
  if (info.fileSize !== null && info.fileSize > cap) return { kind: 'rejected', reason: 'too_large', sizeHint: info.fileSize }
  const bytes = await bodyOf(source, job, cap)
  if (!bytes) return { kind: 'rejected', reason: 'too_large', sizeHint: cap + 1 }
  const verdict = checkMedia({ kind: job.kind, declaredMime: info.mimeType, bytes, expectedBytes: info.fileSize })
  if (!verdict.ok) return { kind: 'rejected', reason: verdict.reason, sizeHint: bytes.length }
  return { kind: 'ok', mime: verdict.mime, bytes }
}
