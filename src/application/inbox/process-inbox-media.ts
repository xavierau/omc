import type { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import type { InboxLogFn } from '@/domain/ports/inbox'
import { inboxMediaPath, type InboxMediaJob, type InboxMediaObjects, type InboxMediaRow, type InboxMediaRows, type InboxMediaSource } from '@/domain/inbox/inbox-media-ports'
import type { MediaRouting } from '@/domain/inbox/media-routing'
import { sizeBucket } from '@/domain/inbox/media-type-policy'
import { downloadInboxMedia, MediaTransientError } from './download-inbox-media'
import { safeErrorText } from './inbox-cipher'

/**
 * INBOX-003 D3 (threat R3–R5, R8, R11): one `inbox-media` job.
 *
 *   download (capped, sniffed) → seal with the inbox keyring → upload to
 *   inbox-media/<restaurant>/<message> → media_status 'stored'; a refusal, a
 *   missing key or the last failed attempt → 'failed'. A transient failure on
 *   an earlier attempt rethrows so the queue retries it (≤ 3 attempts).
 *
 * Then the routing port, exactly once per message: a compare-and-set on the
 * row's routing marker, so a retried or duplicated job never routes twice
 * (R11). Logs carry ids, kind, a size bucket and the outcome only (R8).
 */
export interface ProcessInboxMediaDeps {
  rows: InboxMediaRows
  objects: InboxMediaObjects
  source: InboxMediaSource
  keyring: () => InboxKeyring | null
  routing: MediaRouting
  log: InboxLogFn
}

export interface MediaAttempt {
  /** The queue will not retry after this attempt. */
  final: boolean
}

export type MediaJobOutcome = 'stored' | 'failed' | 'already_stored' | 'missing'

type Plain = { mime: string; bytes: Uint8Array } | null

function logOutcome(deps: ProcessInboxMediaDeps, job: InboxMediaJob, outcome: string, extra: Record<string, unknown> = {}): void {
  const level = outcome === 'stored' || outcome === 'already_stored' ? 'info' : 'warn'
  deps.log(level, 'inbox.media', { restaurantId: job.restaurantId, messageId: job.messageId, kind: job.kind, outcome, ...extra })
}

async function failRow(deps: ProcessInboxMediaDeps, job: InboxMediaJob, reason: string, size: number | null): Promise<Plain> {
  await deps.rows.markFailed(job.restaurantId, job.messageId)
  logOutcome(deps, job, 'failed', { reason, sizeBucket: sizeBucket(size) })
  return null
}

async function downloadAndStore(deps: ProcessInboxMediaDeps, job: InboxMediaJob, keyring: InboxKeyring): Promise<Plain> {
  const result = await downloadInboxMedia(deps.source, job)
  if (result.kind === 'rejected') return failRow(deps, job, result.reason, result.sizeHint)
  const sealed = keyring.sealBytes(result.bytes)
  await deps.objects.put(inboxMediaPath(job.restaurantId, job.messageId), sealed.bytes)
  await deps.rows.markStored(job.restaurantId, job.messageId, { mime: result.mime, bytes: result.bytes.length, keyId: sealed.keyId })
  logOutcome(deps, job, 'stored', { sizeBucket: sizeBucket(result.bytes.length) })
  return { mime: result.mime, bytes: result.bytes }
}

async function storeNew(deps: ProcessInboxMediaDeps, job: InboxMediaJob, attempt: MediaAttempt): Promise<Plain> {
  const keyring = deps.keyring()
  if (!keyring) return failRow(deps, job, 'no_key', null)
  try {
    return await downloadAndStore(deps, job, keyring)
  } catch (err) {
    const reason = err instanceof MediaTransientError ? err.reason : safeErrorText(err)
    if (!attempt.final) {
      logOutcome(deps, job, 'retry', { reason })
      throw err
    }
    return failRow(deps, job, reason, null)
  }
}

/** A retry after a successful store: the stored object, opened again, for the routing port. */
async function reopenStored(deps: ProcessInboxMediaDeps, job: InboxMediaJob, row: InboxMediaRow): Promise<Plain> {
  const keyring = deps.keyring()
  if (!keyring || !row.keyId || !row.media.mime) return null
  try {
    const sealed = await deps.objects.get(inboxMediaPath(job.restaurantId, job.messageId))
    return sealed ? { mime: row.media.mime, bytes: keyring.openBytes({ bytes: sealed, keyId: row.keyId }) } : null
  } catch (err) {
    deps.log('warn', 'inbox.media', { restaurantId: job.restaurantId, messageId: job.messageId, outcome: 'reopen_failed', error: safeErrorText(err) })
    return null
  }
}

function captionOf(deps: ProcessInboxMediaDeps, row: InboxMediaRow): string | null {
  const keyring = deps.keyring()
  if (!keyring || !row.caption) return null
  try {
    return keyring.open(row.caption)
  } catch {
    return null
  }
}

async function routeOnce(deps: ProcessInboxMediaDeps, job: InboxMediaJob, row: InboxMediaRow, media: Plain): Promise<void> {
  if (row.routed || !row.providerMessageId) return
  if (!(await deps.rows.claimRouting(job.restaurantId, job.messageId))) return
  try {
    await deps.routing.route({
      restaurantId: job.restaurantId,
      messageId: row.providerMessageId,
      phone: row.phoneE164,
      phoneNumberId: job.phoneNumberId,
      caption: captionOf(deps, row),
      media,
      kind: job.kind,
    })
  } catch (err) {
    deps.log('error', 'inbox.media_route_failed', { restaurantId: job.restaurantId, messageId: job.messageId, kind: job.kind, error: safeErrorText(err) })
  }
}

export async function processInboxMedia(deps: ProcessInboxMediaDeps, job: InboxMediaJob, attempt: MediaAttempt): Promise<MediaJobOutcome> {
  const row = await deps.rows.findForJob(job.restaurantId, job.messageId)
  if (!row) {
    logOutcome(deps, job, 'missing')
    return 'missing'
  }
  const pendingOrFailed = row.media.status === 'pending' || row.media.status === 'failed'
  const media = pendingOrFailed ? await storeNew(deps, job, attempt) : row.media.status === 'stored' ? await reopenStored(deps, job, row) : null
  await routeOnce(deps, job, row, media)
  if (!pendingOrFailed) return row.media.status === 'stored' ? 'already_stored' : 'missing'
  return media ? 'stored' : 'failed'
}
