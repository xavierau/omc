import type { InboxKeyring } from '@/domain/inbox/inbox-keyring'
import type { InboxMediaJob, InboxMediaStaleRows, StalePendingMedia } from '@/domain/inbox/inbox-media-ports'
import type { InboxLogFn } from '@/domain/ports/inbox'
import { safeErrorText } from './inbox-cipher'

/**
 * INBOX-003 W1a-fix1 F1 backstop: a pilot photo / voice note whose media job
 * never ran (the enqueue failed, the worker or the inline runner died, Redis
 * lost the job) must not stay 'pending' forever, unrouted.
 *
 * Every media row still pending 10 minutes after it was stored is handed to
 * the queue again, under the job id the webhook used (the queue leaves a job
 * that still exists alone). The provider media id comes from the row's
 * sealed ref; when it is older than 24 h (past any useful retry) or will not
 * open, the job gets none and fails the media without a download, still
 * routing the caption once. A row the webhook already routed keeps its claim,
 * so the job only stores the media.
 *
 * Runs every 5 minutes on the inbox-media worker and in the daily prune cron.
 * The log line carries counts only (R8).
 */
export const STALE_PENDING_MIN_AGE_MS = 10 * 60 * 1000
export const MEDIA_REF_MAX_AGE_MS = 24 * 60 * 60 * 1000
const SWEEP_LIMIT = 100

export interface StaleMediaSweepDeps {
  stale: InboxMediaStaleRows
  keyring: () => InboxKeyring | null
  /** Hand a job to the queue again under its deterministic id (requeueInboxMediaJob, or the inline runner). */
  requeue: (job: InboxMediaJob) => Promise<void>
  now: () => Date
  log: InboxLogFn
}

export interface StaleMediaSweepReport {
  found: number
  requeued: number
  /** Rows of a restaurant with no sending number (nothing can be downloaded or sent). */
  skipped: number
  failed: number
  /** Requeued without a provider media id (the job fails the media and routes the caption). */
  refLost: number
}

function providerMediaIdOf(row: StalePendingMedia, deps: StaleMediaSweepDeps): string | null {
  const keyring = deps.keyring()
  if (!row.ref || !keyring) return null
  if (deps.now().getTime() - Date.parse(row.createdAt) > MEDIA_REF_MAX_AGE_MS) return null
  try {
    return keyring.open(row.ref)
  } catch {
    return null
  }
}

async function requeueOne(row: StalePendingMedia, deps: StaleMediaSweepDeps, report: StaleMediaSweepReport): Promise<void> {
  if (!row.phoneNumberId) {
    report.skipped += 1
    return
  }
  const providerMediaId = providerMediaIdOf(row, deps)
  try {
    await deps.requeue({ restaurantId: row.restaurantId, messageId: row.messageId, providerMediaId, phoneNumberId: row.phoneNumberId, kind: row.kind })
    report.requeued += 1
    if (providerMediaId === null) report.refLost += 1
  } catch (err) {
    report.failed += 1
    deps.log('error', 'inbox.media_sweep_failed', { restaurantId: row.restaurantId, messageId: row.messageId, error: safeErrorText(err) })
  }
}

export async function sweepStalePendingMedia(deps: StaleMediaSweepDeps): Promise<StaleMediaSweepReport> {
  const rows = await deps.stale.listStalePending(STALE_PENDING_MIN_AGE_MS, SWEEP_LIMIT)
  const report: StaleMediaSweepReport = { found: rows.length, requeued: 0, skipped: 0, failed: 0, refLost: 0 }
  for (const row of rows) await requeueOne(row, deps, report)
  if (rows.length > 0) deps.log('info', 'inbox.media_swept', { ...report })
  return report
}
